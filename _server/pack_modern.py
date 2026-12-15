"""在工程根目录运行 python _server/pack_modern.py，直接从源码构建工坊增量包。

编辑 editor.html 或更新 Monaco 后，可用 --local-boot-only 单独刷新双击启动所需的脚本。
"""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from time import localtime
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED


SERVER = Path(__file__).resolve().parent
ROOT = SERVER.parent
OUTPUT = ROOT / "魔塔工坊-新版编辑器增量包.zip"
ENTRY = "editor-modern.html"
ADAPTERS = ("editor.js", "editor_blockly.js", "editor_mappanel.js", "editor_monaco.js", "editor_multi.js")
AWESOMPLETE = "thirdparty/awesomplete.css"
HELPERS = ("beautify.min.js", "jshint.min.js", "acorn.min.js", "tern.min.js")
MONACO = ("LICENSE", "LICENSE.monaco", "ThirdPartyNotices.txt", "defs.js", "doc_comment.js",
          "editor.worker.js", "monaco.css", "monaco.js")

# 增量包保留目标工程自己的语法、解析器、积木配置和辅助库。
SERVER_TEMPLATE = """async function serverTemplate() {
    const [res,originalPage]=await Promise.all([
        fetch('./editor-modern/template.html',{cache:'no-cache'}),
        fetch('./editor.html',{cache:'no-cache'})
    ]);
    if (!res.ok) throw Error('无法读取 editor-modern/template.html，请检查安装目录');
    if (!originalPage.ok) throw Error('无法读取工程原有的 editor.html');
    const helpers=(await originalPage.text()).includes('_server/monaco/beautify.min.js')?'_server/monaco/':'_server/CodeMirror/';
    return {template:await res.text(),helpers};
}"""


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"无法唯一匹配 {old}，请检查打包规则")
    return text.replace(old, new)


def local_boot(template, worker):
    # file: 下不能用 fetch 读取相邻模板或把相邻 JS 直接当 Worker 启动。
    payload = json.dumps({"template": template, "worker": worker}, ensure_ascii=False, indent=2)
    return ("// 由 _server/pack_modern.py 自动生成。\nwindow.workshopLocalBoot = " + payload + ";\n").encode("utf-8")


def refresh_local_boot():
    template = (ROOT / "editor.html").read_bytes().decode("utf-8")
    worker = (SERVER / "monaco/editor.worker.js").read_bytes().decode("utf-8")
    path = SERVER / "monaco/local_boot.js"
    content = local_boot(template, worker)
    if not path.exists() or path.read_bytes() != content:
        path.write_bytes(content)
    print(path, len(content), "bytes")


def build_template():
    html = (ROOT / "editor.html").read_text(encoding="utf-8")
    for name in HELPERS:
        html = replace_once(html, "_server/monaco/" + name, "_server/CodeMirror/" + name)
    for path in (*ADAPTERS, AWESOMPLETE, "css/", "monaco/"):
        html = html.replace("_server/" + path, "editor-modern/" + path)
    return html


def inline_script(match):
    path = match.group(1)
    code = (ROOT / path).read_text(encoding="utf-8")
    if "</script" in code.lower():
        raise ValueError(f"{path} 中的 </script 可能提前终止内嵌脚本")
    return "<script>\n" + code + "\n</script>"


def build_entry(html):
    # 只重定向入口自身的静态依赖，不改写后面内联的模块及目标工程辅助库路径。
    for path in (AWESOMPLETE, "css/", "monaco/monaco.css", "monaco/local_boot.js", "blockly/mota_renderer.js"):
        html = html.replace("_server/" + path, "editor-modern/" + path)
    # 独立双击时，工程的积木配置仍会给出相对 _server 的媒体目录。
    inject = "options={...options,renderer:'mota'};"
    html = replace_once(html, inject, inject + "\n            if(local) options.media='editor-modern/blockly/media/';")
    html, count = re.subn(r"^async function serverTemplate\(\)\s*\{.*?^\}", SERVER_TEMPLATE, html, flags=re.M | re.S)
    if count != 1:
        raise ValueError("无法唯一匹配 serverTemplate()，请检查编辑器入口")
    for name in ("editor_local_fs.js", "editor_local.js", "editor_search.js", "editor_search_data.js",
                 "editor_property_fields.js", "editor_item_changes.js", "editor_enemy_changes.js",
                 "editor_batch_items.js", "editor_flow_selection.js", "editor_block_selection.js",
                 "editor_map_selection.js"):
        if html.count(f'<script src="_server/{name}"></script>') != 1:
            raise ValueError(f"请检查入口引用 {name}")
    if "editor-modern/monaco/local_boot.js" not in html:
        raise ValueError("请检查本地启动脚本的加载路径")
    return re.sub(r'<script src="(_server/editor_[a-z_]+\.js)"></script>', inline_script, html).encode("utf-8")


def build_parts():
    template = build_template()
    guide = (SERVER / "modern_install.txt").read_text(encoding="utf-8").replace("\n", "\r\n")
    parts = {
        ENTRY: build_entry((ROOT / ENTRY).read_text(encoding="utf-8")),
        "editor-modern/template.html": template.encode("utf-8"),
        "editor-modern/config.json": b"{}\n",
        "editor-modern/安装说明.txt": guide.encode("utf-8-sig"),
    }
    media = sorted(f.relative_to(SERVER).as_posix() for f in (SERVER / "blockly/media").glob("*") if f.is_file())
    if "blockly/media/sprites_white.png" not in media:
        raise ValueError("缺少 Blockly 媒体文件，请检查 _server/blockly/media")
    for path in (AWESOMPLETE, "thirdparty/LICENSE.md", "blockly/LICENSE", "blockly/NOTICE.md",
                 *media, *("monaco/" + name for name in MONACO)):
        parts["editor-modern/" + path] = (SERVER / path).read_bytes()
    worker = parts["editor-modern/monaco/editor.worker.js"].decode("utf-8")
    parts["editor-modern/monaco/local_boot.js"] = local_boot(template, worker)
    for path in (*ADAPTERS, "blockly/mota_renderer.js", "css/editor.css",
                 "css/editor_color.css", "css/editor_color_dark.css"):
        code = (SERVER / path).read_text(encoding="utf-8")
        if path == "editor.js":
            code = replace_once(code, "editor.config = new editor_config();",
                                "editor.config = new editor_config();\n    editor.config.address = 'editor-modern/config.json';")
        if path in ("editor.js", "editor_mappanel.js"):
            code = replace_once(code, "_server/css/", "editor-modern/css/")
        if path == "editor_monaco.js":
            code = replace_once(code, "_server/monaco/editor.worker.js", "editor-modern/monaco/editor.worker.js")
        parts["editor-modern/" + path] = code.encode("utf-8")
    return parts


def build():
    parts = build_parts()
    # 同一份入口重复构建时沿用其时间戳，避免打包时间改变校验和。
    stamp = localtime((ROOT / ENTRY).stat().st_mtime)[:6]
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        for name, content in sorted(parts.items()):
            archive.writestr(ZipInfo(name, stamp), content, compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(output) as archive:
        for name, content in parts.items():
            if archive.read(name) != content:
                raise ValueError(f"打包校验失败 {name}")
    data = output.getvalue()
    OUTPUT.write_bytes(data)
    print(OUTPUT, len(parts), "files,", len(data), "bytes")
    print("ZIP SHA256", sha256(data).hexdigest())
    print("HTML SHA256", sha256(parts[ENTRY]).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--local-boot-only", action="store_true", help="只刷新样板的本地启动脚本，不生成增量包")
    options = parser.parse_args()
    refresh_local_boot()
    if not options.local_boot_only:
        build()
