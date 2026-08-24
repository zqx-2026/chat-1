// Markdown -> Word (.docx) 转换脚本
// 使用 marked 解析 Markdown AST，docx 库生成 Word 文档
// 依赖位于 C:/tools/md2docx/node_modules
const fs = require("fs");
const path = require("path");
const markedPkg = require("C:/tools/md2docx/node_modules/marked");
const docxPkg = require("C:/tools/md2docx/node_modules/docx");
const { marked } = markedPkg;
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel,
  Table, TableRow, TableCell, WidthType, ShadingType,
  BorderStyle, ExternalHyperlink, AlignmentType,
} = docxPkg;

// ---------- 配置 ----------
const INPUT = process.argv[2];
const OUTPUT = process.argv[3] || INPUT.replace(/\.md$/i, ".docx");

// 中文字体
const CN_FONT = "微软雅黑";
const MONO_FONT = "Consolas";
const CODE_BG = "F2F2F2";
const HEAD_BG = "D9E2F3";
const INLINE_CODE_BG = "F0F0F0";
const LINK_COLOR = "0563C1";

// ---------- 行内元素 -> TextRun/超链接 ----------
function inlineToRuns(tokens) {
  if (typeof tokens === "string") return [new TextRun({ text: tokens })]; // 表格单元格可能是纯字符串
  const runs = [];
  for (const t of tokens || []) {
    switch (t.type) {
      case "text":
        runs.push(new TextRun({ text: t.text }));
        break;
      case "code":
        runs.push(new TextRun({
          text: t.text,
          font: { ascii: MONO_FONT, hAnsi: MONO_FONT, eastAsia: CN_FONT },
          size: 18,
          shading: { type: ShadingType.CLEAR, fill: INLINE_CODE_BG, color: "auto" },
        }));
        break;
      case "strong":
        runs.push(new TextRun({ text: t.tokens?.map(x => x.text || "").join("") || t.text || "", bold: true }));
        break;
      case "em":
        runs.push(new TextRun({ text: t.tokens?.map(x => x.text || "").join("") || t.text || "", italics: true }));
        break;
      case "del":
        runs.push(new TextRun({ text: t.tokens?.map(x => x.text || "").join("") || t.text || "", strike: true }));
        break;
      case "link": {
        const label = (t.tokens || []).map(x => x.text || "").join("") || t.href;
        runs.push(new ExternalHyperlink({
          children: [new TextRun({ text: label, color: LINK_COLOR, underline: {} })],
          link: t.href,
        }));
        break;
      }
      case "br":
        runs.push(new TextRun({ break: 1 }));
        break;
      default:
        if (t.text) runs.push(new TextRun({ text: t.text }));
        break;
    }
  }
  return runs;
}

// 简单文本（无样式）用于表头等
function plainText(tokens) {
  if (typeof tokens === "string") return tokens;
  return (tokens || []).map(x => x.text || "").join("") || "";
}

// ---------- 块级元素 -> docx 子元素数组 ----------
function blocksToChildren(tokens) {
  const children = [];
  for (const t of tokens) {
    switch (t.type) {
      case "heading": {
        const levelMap = {
          1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2,
          3: HeadingLevel.HEADING_3, 4: HeadingLevel.HEADING_4,
          5: HeadingLevel.HEADING_5, 6: HeadingLevel.HEADING_6,
        };
        children.push(new Paragraph({
          heading: levelMap[t.depth] || HeadingLevel.HEADING_3,
          children: inlineToRuns(t.tokens),
          spacing: { before: t.depth <= 2 ? 360 : 240, after: 120 },
        }));
        break;
      }
      case "paragraph":
        children.push(new Paragraph({
          children: inlineToRuns(t.tokens),
          spacing: { after: 120, line: 320 },
        }));
        break;
      case "code": {
        const lines = t.text.replace(/\r\n/g, "\n").split("\n");
        lines.forEach((line, i) => {
          children.push(new Paragraph({
            children: [new TextRun({
              text: line === "" ? " " : line,
              font: { ascii: MONO_FONT, hAnsi: MONO_FONT, eastAsia: CN_FONT },
              size: 18,
            })],
            shading: { type: ShadingType.CLEAR, fill: CODE_BG, color: "auto" },
            indent: { left: 320 },
            spacing: { before: i === 0 ? 80 : 0, after: i === lines.length - 1 ? 120 : 0 },
          }));
        });
        break;
      }
      case "table": {
        const makeCell = (cellObj, isHead, align) => {
          // marked v15 单元格是 {text, tokens, header, align} 对象，取 tokens 数组
          const cellTokens = Array.isArray(cellObj) ? cellObj : (cellObj && cellObj.tokens) || "";
          const cell = new TableCell({
            shading: isHead ? { type: ShadingType.CLEAR, fill: HEAD_BG, color: "auto" } : undefined,
            margins: { top: 60, bottom: 60, left: 100, right: 100 },
            children: [new Paragraph({
              children: isHead
                ? [new TextRun({ text: plainText(cellTokens), bold: true })]
                : inlineToRuns(cellTokens),
              alignment: align === "center" ? AlignmentType.CENTER : align === "right" ? AlignmentType.RIGHT : AlignmentType.LEFT,
              spacing: { after: 0 },
            })],
          });
          return cell;
        };
        const rows = [];
        if (t.header) {
          rows.push(new TableRow({
            tableHeader: true,
            children: t.header.map((h, i) => makeCell(h, true, t.align ? t.align[i] : undefined)),
          }));
        }
        (t.rows || []).forEach(row => {
          rows.push(new TableRow({
            children: row.map((c, i) => makeCell(c, false, t.align ? t.align[i] : undefined)),
          }));
        });
        children.push(new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows,
          spacing: { before: 120, after: 160 },
        }));
        break;
      }
      case "list": {
        // 递归渲染列表（支持嵌套）
        const renderListItems = (items, ordered, start, depth) => {
          let idx = start || 1;
          for (const item of items) {
            const itemTokens = (item.tokens || []).filter(x => x.type !== "list");
            const nested = (item.tokens || []).find(x => x.type === "list");
            const runs = inlineToRuns(itemTokens);
            if (ordered) {
              children.push(new Paragraph({
                children: [new TextRun({ text: `${idx}. `, bold: true }), ...runs],
                indent: { left: 320 * (depth + 1), hanging: 260 },
                spacing: { after: 60 },
              }));
              idx++;
            } else {
              children.push(new Paragraph({
                children: [new TextRun({ text: "• ", color: "666666" }), ...runs],
                indent: { left: 320 * (depth + 1), hanging: 240 },
                spacing: { after: 60 },
              }));
            }
            if (nested) renderListItems(nested.items, nested.ordered, nested.start, depth + 1);
          }
        };
        renderListItems(t.items, t.ordered, t.start, 0);
        children.push(new Paragraph({ text: "", spacing: { after: 80 } }));
        break;
      }
      case "blockquote": {
        const inner = blocksToChildren(t.tokens);
        for (const el of inner) {
          if (el instanceof Paragraph) {
            children.push(new Paragraph({
              children: el.children || [],
              border: { left: { style: BorderStyle.SINGLE, size: 18, color: "999999", space: 6 } },
              indent: { left: 400 },
              spacing: { after: 120 },
            }));
          } else {
            children.push(el);
          }
        }
        break;
      }
      case "hr":
        children.push(new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "CCCCCC" } },
          spacing: { before: 80, after: 120 },
        }));
        break;
      case "html":
        // 忽略原始 HTML 标签，只取纯文本
        if (t.text) {
          const clean = t.text.replace(/<[^>]+>/g, "").trim();
          if (clean) children.push(new Paragraph({ text: clean, spacing: { after: 120 } }));
        }
        break;
      case "space":
        break;
      default:
        if (t.text) children.push(new Paragraph({ text: t.text, spacing: { after: 120 } }));
        break;
    }
  }
  return children;
}

// ---------- 主流程 ----------
function convert() {
  const md = fs.readFileSync(INPUT, "utf8");
  const tokens = marked.lexer(md);
  const body = blocksToChildren(tokens);

  // 封面标题
  const cover = [
    new Paragraph({
      text: "RuoYi-Vue-Plus 环境配置与核心代码解析报告",
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { before: 2000, after: 200 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: "项目：RuoYi-Vue-Plus（后端 5.X 分支）+ ruoyi-plus-vben5（前端 Vben5）", color: "666666", size: 20 }),
      ],
      alignment: AlignmentType.CENTER,
      spacing: { after: 80 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: "生成日期：2026-08-20", color: "666666", size: 20 }),
      ],
      alignment: AlignmentType.CENTER,
      spacing: { after: 160 },
    }),
    new Paragraph({
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "BBBBBB" } },
      spacing: { after: 400 },
    }),
  ];

  const doc = new Document({
    creator: "Qoder",
    title: "RuoYi-Vue-Plus 环境配置与核心代码解析报告",
    styles: {
      default: {
        document: {
          run: {
            font: { ascii: "Calibri", hAnsi: "Calibri", eastAsia: CN_FONT },
            size: 21, // 10.5pt 五号
          },
          paragraph: { spacing: { line: 320 } },
        },
      },
    },
    sections: [{
      properties: {
        page: {
          margin: { top: 1200, bottom: 1200, left: 1440, right: 1440 },
        },
      },
      children: [...cover, ...body],
    }],
  });

  Packer.toBuffer(doc).then(buf => {
    fs.writeFileSync(OUTPUT, buf);
    console.log("OK: " + OUTPUT + "  (" + buf.length + " bytes)");
  }).catch(err => {
    console.error("FAIL: " + err.message);
    process.exit(1);
  });
}

convert();
