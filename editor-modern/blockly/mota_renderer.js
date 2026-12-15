// 魔塔编辑器的 Blockly 渲染器（Blockly 3.20200402.1）。
// 通过原生渲染器注册接口加载，主画布与分类列表共用一套测量和绘制规则。
(function (Blockly) {
    'use strict';

    const rendering = Blockly.blockRendering;
    // 色相来自 MotaAction.g4。按实际色相建表，未定义的扩展积木继续使用自己的颜色。
    const colours = new Map([
        [250, '#5145a0', '#9283f4'], // 入口、分支
        [70,  '#205e90', '#4b9bd7'], // 文字
        [285, '#42516a', '#7589a5'], // 注释
        [130, '#0d6b5c', '#37b498'], // 数值
        [175, '#0a697e', '#40b3c3'], // 地图
        [220, '#354e9b', '#6889ef'], // 流程控制
        [20,  '#9b522c', '#ed9665'],
        [45,  '#895d1c', '#da9e37'],
        [359, '#a13e54', '#e8758e'],
        [330, '#843865', '#da80b1'], // 表达式
        [310, '#713e85', '#c787ed']  // 标识符
    ].map(([hue, colourPrimary, colourTertiary]) => [
        Blockly.utils.parseBlockColour(hue).hex, {colourPrimary, colourTertiary, colourSecondary: colourPrimary}
    ]));

    class MotaConstants extends rendering.ConstantProvider {
        constructor() {
            super();
            this.CORNER_RADIUS = 8;
            this.LIP_RADIUS = 4;
            this.NOTCH_WIDTH = 22;
            this.NOTCH_HEIGHT = 5;
            this.STATEMENT_INPUT_NOTCH_OFFSET = this.NOTCH_OFFSET_LEFT = 18;
            this.STATEMENT_INPUT_PADDING_LEFT = 22;
            this.BETWEEN_STATEMENT_PADDING_Y = 7;
            this.TOP_ROW_MIN_HEIGHT = this.BOTTOM_ROW_MIN_HEIGHT = 8;
            this.BOTTOM_ROW_AFTER_STATEMENT_MIN_HEIGHT = 12;
            this.TAB_WIDTH = 7;
            this.TAB_HEIGHT = 14;
            this.TAB_OFFSET_FROM_TOP = 9;
            this.EMPTY_INLINE_INPUT_HEIGHT = 34;
            this.EMPTY_INLINE_INPUT_PADDING = 32;
            this.MEDIUM_PADDING = 8;
            this.LARGE_PADDING = 12;
            this.FIELD_TEXT_FONTFAMILY = '"Segoe UI", "Microsoft YaHei UI", sans-serif';
            this.FIELD_TEXT_FONTSIZE = 10.5;
            this.FIELD_TEXT_FONTWEIGHT = '500';
            this.FIELD_BORDER_RECT_RADIUS = 7;
            this.FIELD_BORDER_RECT_HEIGHT = this.FIELD_DROPDOWN_BORDER_RECT_HEIGHT = 22;
            this.FIELD_BORDER_RECT_X_PADDING = 8;
            this.FIELD_COLOUR_DEFAULT_HEIGHT = 20;
            this.FIELD_CHECKBOX_X_OFFSET = 4;
            this.FIELD_DROPDOWN_SVG_ARROW = true;
            this.FIELD_DROPDOWN_SVG_ARROW_DATAURI = 'data:image/svg+xml,' + encodeURIComponent(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="M2 4l4 4 4-4" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>');
        }

        createBlockStyle_(hex) {
            const style = colours.get(hex);
            return style ? this.validatedBlockStyle_(style) : super.createBlockStyle_(hex);
        }

        // 默认的黄色网格会盖住禁用事件中的文本，保留独立的 SVG 图案和状态。
        createDom(svg, name, scope) {
            super.createDom(svg, name, scope);
            this.disabledPattern_.querySelector('rect').setAttribute('fill', 'var(--mota-disabled)');
            const stripe = this.disabledPattern_.querySelector('path');
            stripe.setAttribute('d', 'M0 10L10 0');
            stripe.setAttribute('stroke', '#8592a84d');
        }

        getCSS_(scope) {
            return super.getCSS_(scope).concat(`
                ${scope} {
                    --mota-disabled:#384151; --mota-field:#08132985; --mota-border:#ffffff40;
                    --mota-check:#87ffdb; --mota-focus:#61edcf;
                }
                .light ${scope} {
                    --mota-disabled:#dfe5ec; --mota-field:#ffffffed;
                    --mota-check:#166553; --mota-focus:#08765e;
                }
                ${scope} .motaBlock {--mota-ink:#fff}
                .light ${scope} .motaBlock {
                    --mota-ink:color-mix(in srgb,var(--mota-color) 78%,black);
                    --mota-border:color-mix(in srgb,var(--mota-color) 38%,white);
                }
                .light ${scope} .motaBlock:not(.blocklyDisabled,.blocklyInsertionMarker)>.blocklyPath {
                    fill:color-mix(in srgb,var(--mota-color) 19%,white);
                }
                .light ${scope} .motaBlock:not(.blocklySelected,.blocklyInsertionMarker)>.blocklyPath {
                    stroke:color-mix(in srgb,var(--mota-color) 58%,white);
                }
                .light ${scope} .blocklyDropdownRect~image:last-child {filter:brightness(.34)}
                ${scope} .blocklyPath {stroke-width:1.2;stroke-linejoin:round}
                ${scope} .motaPlaceholder>.blocklyPath {stroke:var(--mota-ink);stroke-dasharray:4 3;stroke-opacity:.65}
                ${scope} .blocklySelected>.blocklyPath {stroke:var(--mota-focus);stroke-width:2.5}
                ${scope} .blocklyHighlightedConnectionPath {stroke:#ffc24a;stroke-width:4}
                ${scope} .motaBlock .blocklyText {fill:var(--mota-ink)!important}
                ${scope} .motaBlock .blocklyFieldRect:not(.blocklyColourFieldRect) {
                    fill:var(--mota-field)!important;fill-opacity:1!important;stroke:var(--mota-border);stroke-width:1;
                }
                ${scope} .motaBlock .blocklyEditableText:not(.editing):hover>.blocklyFieldRect {
                    stroke:var(--mota-ink);stroke-width:1.5;
                }
                ${scope} .motaBlock .blocklyEditableText>.blocklyCheckbox {fill:var(--mota-check)!important}
            `);
        }

        // 顶部与底部沿相反方向走同一条曲线，嵌套入口也用这个接口。
        makeNotch() {
            const notch = super.makeNotch();
            const path = sign => {
                const x = sign * notch.width / 5, y = notch.height;
                return ' c ' + x + ' 0 ' + x + ' ' + y + ' ' + 2*x + ' ' + y +
                    ' h ' + x + ' c ' + x + ' 0 ' + x + ' ' + -y + ' ' + 2*x + ' ' + -y;
            };
            notch.pathLeft = path(1);
            notch.pathRight = path(-1);
            return notch;
        }

        makePuzzleTab() {
            const tab = super.makePuzzleTab();
            const path = sign => {
                const x = tab.width, y = sign * tab.height / 2;
                return ' c 0 ' + .6*y + ' ' + -x + ' ' + .4*y + ' ' + -x + ' ' + y +
                    ' c 0 ' + .6*y + ' ' + x + ' ' + .4*y + ' ' + x + ' ' + y;
            };
            tab.pathDown = path(1);
            tab.pathUp = path(-1);
            return tab;
        }
    }

    // 首行图标只占用渲染空间，不向事件或 XML 插入字段。
    const glyphs = {
        250: 'M4 4v8q0 2 2 2h8m-3-3 3 3-3 3M4 8h9m-3-3 3 3-3 3',
        70: 'M3 3h14v11H9l-4 3v-3H3zM6 7h8M6 10h5',
        285: 'M4 4h12v9l-4 4H4zM12 17v-4h4M7 8h6M7 11h3',
        130: 'M3 5h8m3 0h3M3 10h3m3 0h8M3 15h8m3 0h3M11 3v4M6 8v4M11 13v4',
        175: 'M2 4l5-2 6 2 5-2v14l-5 2-6-2-5 2zM7 2v14m6-12v14',
        220: 'M5 3v14m0-7c0-5 10-1 10-7m-3 2 3-2 2 3M2 14l3 3 3-3',
        20: 'M2 10Q9 10 10 2q1 8 8 8-7 0-8 8-1-8-8-8z',
        45: 'M7 14V5l10-2v9M7 14a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M17 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
        359: 'M3 13 14 2l4 4L7 17l-5 1zM11 5l4 4'
    };

    class MotaRenderInfo extends Blockly.thrasos.RenderInfo {
        addElemSpacing_() {
            super.addElemSpacing_();
            if (this.outputConnection) {
                this.topRow.minHeight = this.bottomRow.minHeight = 5;
                return;
            }
            const first = this.inputRows[0].elements;
            if (this.isCollapsed || this.isInsertionMarker || !first[1] || !rendering.Types.isField(first[1])) return;
            const path = this.block_.previousConnection ? glyphs[this.block_.getHue()] : 'M5 3l11 7-11 7z';
            if (path && !first[1].isEditable) {
                first[0].width += 22;
                this.glyph = {path, label: first[1]};
            }
        }
    }

    class MotaDrawer extends rendering.Drawer {
        drawInternals_() {
            super.drawInternals_();
            const {glyph, RTL} = this.info_, path = this.block_.pathObject;
            if (!glyph) {
                if (path.symbol) path.symbol.setAttribute('display', 'none');
                return;
            }
            if (!path.symbol) {
                path.symbol = Blockly.utils.dom.createSvgElement('path', {
                    fill: 'none', stroke: 'var(--mota-ink)', 'stroke-width': 1.65, 'stroke-linecap': 'round',
                    'stroke-linejoin': 'round', opacity: .86, 'pointer-events': 'none'
                }, path.svgRoot);
            }
            const x = glyph.label.xPos - 22, y = glyph.label.centerline - 8;
            path.symbol.setAttribute('d', glyph.path);
            path.symbol.setAttribute('transform', `translate(${RTL ? -x-16 : x} ${y}) scale(.8)`);
            path.symbol.removeAttribute('display');
        }

        layoutField_(item) {
            super.layoutField_(item);
            if (item.field instanceof Blockly.FieldCheckbox) {
                const root = item.field.getSvgRoot(), rect = root.querySelector('rect');
                rect.setAttribute('height', item.width);
                rect.setAttribute('y', (item.height - item.width) / 2);
                rect.setAttribute('rx', 5);
                rect.setAttribute('ry', 5);
            }
        }

        // 测量、嵌套和吸附偏移均由 Blockly 计算。轮廓直接使用测量后的绝对坐标。
        drawTop_() {
            const {topRow: row, startY: y, startX: x, width: right} = this.info_;
            const r = this.constants_.CORNER_RADIUS;
            this.positionPreviousConnection_();
            this.outlinePath_ = `M${x} ${y+r} Q${x} ${y} ${x+r} ${y}`;
            if (row.connection) this.outlinePath_ += ` H${row.connection.xPos}` + row.connection.shape.pathLeft;
            this.outlinePath_ += ` H${right-r} Q${right} ${y} ${right} ${y+r}`;
        }

        drawBottom_() {
            const {bottomRow: row, startX: x, width: right} = this.info_;
            const y = row.baseline, r = this.constants_.CORNER_RADIUS;
            this.positionNextConnection_();
            this.outlinePath_ += ` V${y-r} Q${right} ${y} ${right-r} ${y}`;
            if (row.connection) {
                this.outlinePath_ += ` H${row.connection.xPos+row.connection.width}` + row.connection.shape.pathRight;
            }
            this.outlinePath_ += ` H${x+r} Q${x} ${y} ${x} ${y-r}`;
        }

        drawRightSideRow_(row) {
            if (!row.height) return;
            const inset = row.precedesStatement ? this.constants_.LIP_RADIUS : 0;
            const end = Math.min(row.yPos + row.height - inset, this.info_.bottomRow.baseline - this.constants_.CORNER_RADIUS);
            this.outlinePath_ += ` V${end}`;
        }

        drawJaggedEdge_(row) {
            // 折叠标记向内收，避免轮廓超出 Blockly 测得的宽度。
            this.outlinePath_ += ` V${row.yPos + row.height/2 - 6} l-6 6 6 6 V${row.yPos+row.height}`;
        }

        drawStatementInput_(row) {
            const input = row.getLastInput(), x = input.xPos, y = row.yPos;
            const right = this.info_.width, bottom = y + row.height;
            const r = this.constants_.CORNER_RADIUS, tip = this.constants_.LIP_RADIUS;
            const notch = x + input.notchOffset + input.shape.width;
            this.outlinePath_ += ` Q${right} ${y} ${right-tip} ${y} H${notch}` + input.shape.pathRight +
                ` H${x+r} Q${x} ${y} ${x} ${y+r} V${bottom-r} Q${x} ${bottom} ${x+r} ${bottom}` +
                ` H${right-tip} Q${right} ${bottom} ${right} ${bottom+tip}`;
            this.positionStatementInputConnection_(row);
        }

        drawInlineInput_(input) {
            // 已连接的值块直接覆在父块上，圆角四周不露出画布。空槽逆向绘制。
            if (!input.connectedBlock) {
                const x = input.xPos + input.connectionWidth, y = input.centerline - input.height / 2;
                const right = input.xPos + input.width, bottom = y + input.height;
                const r = this.constants_.CORNER_RADIUS;
                this.inlinePath_ += ` M${x+r} ${y} Q${x} ${y} ${x} ${y+r} V${y+input.connectionOffsetY}` +
                    input.shape.pathDown + ` V${bottom-r} Q${x} ${bottom} ${x+r} ${bottom} H${right-r}` +
                    ` Q${right} ${bottom} ${right} ${bottom-r} V${y+r} Q${right} ${y} ${right-r} ${y} Z`;
            }
            this.positionInlineInputConnection_(input);
        }
    }

    class MotaPath extends rendering.PathObject {
        applyColour(block) {
            super.applyColour(block);
            this.svgRoot.classList.add('motaBlock');
            this.svgRoot.classList.toggle('motaPlaceholder', block.isShadow());
            this.svgRoot.style.setProperty('--mota-color', this.style.colourPrimary);
        }
    }

    class MotaRenderer extends Blockly.thrasos.Renderer {
        makeConstants_() { return new MotaConstants(); }
        makeRenderInfo_(block) { return new MotaRenderInfo(this, block); }
        makeDrawer_(block, info) { return new MotaDrawer(block, info); }
        makePathObject(root, style) { return new MotaPath(root, style, this.getConstants()); }
    }

    rendering.register('mota', MotaRenderer);
})(Blockly);
