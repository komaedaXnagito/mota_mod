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

# Pages 从同一份公开清单取文件，无需上传 ZIP。模块脚本由入口的 script 标签自动收集。
MANIFEST = 'workshop_files.json'
# 只附带工坊已知发行版，避免把站点所在工程的自制语法或解析器分发给其他作者。
# 发布修订版时运行本文件的 blockly_version 对两个标准文件重新取值。
BLOCKLY_RELEASE = {"MotaActionParser.js": "75784:3147120070", "MotaAction.g4": "144476:3380026949"}
ENTRY_PATHS = (AWESOMPLETE, "thirdparty/acorn8.js", "css/", "monaco/monaco.css",
               "monaco/local_boot.js", "blockly/mota_renderer.js")
TEMPLATE_PATHS = (*ADAPTERS, AWESOMPLETE, "css/", "monaco/")
PATCHES = {
    "editor.js": [
        ["editor.config = new editor_config();",
         "editor.config = new editor_config();\n    editor.config.address = 'editor-modern/config.json';"],
        ["_server/css/", "editor-modern/css/"]
    ],
    "editor_mappanel.js": [["_server/css/", "editor-modern/css/"]],
    "editor_monaco.js": [["_server/monaco/editor.worker.js", "editor-modern/monaco/editor.worker.js"]]
}


def download_manifest():
    media = sorted(f.relative_to(SERVER).as_posix() for f in (SERVER / "blockly/media").glob("*") if f.is_file())
    if "blockly/media/sprites_white.png" not in media:
        raise ValueError("缺少 Blockly 媒体文件，请检查 _server/blockly/media")
    assets = [AWESOMPLETE, "thirdparty/LICENSE.md", "thirdparty/acorn8.js", "thirdparty/LICENSE.acorn8.txt",
              "blockly/LICENSE", "blockly/NOTICE.md", *media, *("monaco/" + name for name in MONACO)]
    sources = [*ADAPTERS, "blockly/mota_renderer.js", "css/editor.css", "css/editor_color.css",
               "css/editor_color_dark.css", "css/editor_play.css", "css/editor_asset_layout.css",
               "css/editor_asset_panels.css", "css/editor_asset_stamps.css"]
    # 部分静态站将 Markdown 渲染成 HTML。清单保留这两份许可的原文供离线包使用。
    notices = {name: (SERVER / name).read_bytes().decode("utf-8") for name in assets if name.endswith(".md")}
    return dict(assets=assets, sources=sources, notices=notices, patches=PATCHES, helpers=HELPERS,
                blocklyRelease=BLOCKLY_RELEASE,
                entryPaths=ENTRY_PATHS, templatePaths=TEMPLATE_PATHS)


def manifest_bytes():
    return (json.dumps(download_manifest(), ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def refresh_manifest():
    path = SERVER / MANIFEST
    content = manifest_bytes()
    if not path.exists() or path.read_bytes() != content:
        path.write_bytes(content)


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
    for path in TEMPLATE_PATHS:
        html = html.replace("_server/" + path, "editor-modern/" + path)
    return html


def inline_script(match):
    path = match.group(1)
    code = (ROOT / path).read_text(encoding="utf-8")
    if "</script" in code.lower():
        raise ValueError(f"{path} 中的 </script 可能提前终止内嵌脚本")
    return "<script>\n" + code + "\n</script>"


def blockly_source(name):
    source = (SERVER / name).read_text(encoding='utf-8-sig').strip()
    if name == 'MotaActionParser.js':
        return re.sub(r'^MotaActionParser\s*=\s*', '', source)
    return source


def blockly_version(source):
    # 与站点打包和启动时的 workshopBlocklyVersion 一致，以 UTF-8 字节数和校验值辨认版本。
    data = source.encode('utf-8')
    value = 2166136261
    for byte in data:
        value = (value ^ byte) * 16777619 & 0xffffffff
    return '%d:%d' % (len(data), value)


def blockly_compat():
    def published(name):
        source = blockly_source(name)
        if blockly_version(source) == BLOCKLY_RELEASE[name]:
            return source
    parser = published('MotaActionParser.js') or 'null'
    grammar = json.dumps(published('MotaAction.g4'), ensure_ascii=False)
    return '\n;installWorkshopBlocklyCompat(' + parser + ', ' + grammar + ');\n'


def build_entry(html):
    # 只重定向入口自身的静态依赖，不改写后面内联的模块及目标工程辅助库路径。
    for path in ENTRY_PATHS:
        html = html.replace("_server/" + path, "editor-modern/" + path)
    for name in ("editor_local_fs.js", "editor_local.js", "editor_download.js", "editor_zip.js",
                 "editor_search.js", "editor_search_data.js", "editor_resize.js", "editor_resize_data.js",
                 "editor_asset_layout.js", "editor_asset_grid.js", "editor_asset_sheets.js",
                 "editor_asset_panels.js", "editor_stamp_store.js", "editor_asset_stamps.js",
                 "editor_asset_sections.js", "editor_asset_library.js",
                 "editor_property_fields.js", "editor_item_changes.js", "editor_enemy_changes.js",
                 "editor_batch_items.js", "editor_flow_selection.js", "editor_block_selection.js",
                 "editor_map_selection.js", "editor_merge.js", "editor_write_guard.js", "editor_project_saves.js",
                 "editor_floor_watch.js", "editor_floor_reload.js",
                 "editor_project_watch.js", "editor_project_reload.js", "editor_table_reload.js",
                 "editor_script_reload.js", "editor_resource_reload.js", "editor_play_project.js",
                 "editor_play_runtime.js", "editor_play_map.js",
                 "editor_play_state.js", "editor_play.js"):
        if html.count(f'<script src="_server/{name}"></script>') != 1:
            raise ValueError(f"请检查入口引用 {name}")
    if "editor-modern/monaco/local_boot.js" not in html:
        raise ValueError("请检查本地启动脚本的加载路径")
    return re.sub(r'<script src="(_server/editor_[a-z_]+\.js)"></script>', inline_script, html).encode("utf-8")


def build_parts():
    manifest = download_manifest()
    template = build_template()
    guide = (SERVER / "modern_install.txt").read_text(encoding="utf-8").replace("\n", "\r\n")
    parts = {
        ENTRY: build_entry((ROOT / ENTRY).read_text(encoding="utf-8")),
        "editor-modern/template.html": template.encode("utf-8"),
        "editor-modern/config.json": b"{}\n",
        "editor-modern/" + MANIFEST: manifest_bytes(),
        "安装说明.txt": guide.encode("utf-8-sig"),
    }
    for path in manifest["assets"]:
        parts["editor-modern/" + path] = (SERVER / path).read_bytes()
    worker = parts["editor-modern/monaco/editor.worker.js"].decode("utf-8")
    parts["editor-modern/monaco/local_boot.js"] = local_boot(template, worker)
    for path in manifest["sources"]:
        code = (SERVER / path).read_text(encoding="utf-8")
        for old, new in PATCHES.get(path, []):
            code = replace_once(code, old, new)
        if path == 'editor_blockly.js':
            code += blockly_compat()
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
    parser.add_argument("--local-boot-only", action="store_true", help="只刷新下载清单和本地启动脚本，不生成增量包")
    options = parser.parse_args()
    refresh_manifest()
    refresh_local_boot()
    if not options.local_boot_only:
        build()
