"""Convert one of Tom's Markdown drafts to xml2rfc v3 XML.

Usage: python3 md2rfc.py draft.md meta.json out.xml

The Markdown follows a fixed shape: a header block, "## Abstract", numbered sections
("## 1. Title", "### 1.1. Title"), a references section, then "## Appendix X. Title" sections.
Section numbers in the Markdown are dropped; xml2rfc renumbers in the same order.
"""
import json
import re
import sys
from xml.sax.saxutils import escape

from markdown_it import MarkdownIt

BCP14 = r"\b(MUST NOT|MUST|REQUIRED|SHALL NOT|SHALL|SHOULD NOT|SHOULD|NOT RECOMMENDED|RECOMMENDED|MAY|OPTIONAL)\b"
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
          "September", "October", "November", "December"]


def attr(s):
    return escape(s, {'"': "&quot;"})


class Converter:
    def __init__(self, anchors, use_bcp14):
        self.anchors = anchors
        self.use_bcp14 = use_bcp14
        self.md = MarkdownIt("commonmark").enable("table")

    # ---------- inline ----------
    def text(self, s):
        out = escape(s)
        # citations: [ANCHOR] -> xref
        def cite(m):
            a = m.group(1)
            if a in self.anchors:
                return f'<xref target="{a}"/>'
            return m.group(0)
        out = re.sub(r"\[([A-Za-z0-9][A-Za-z0-9\-]*)\]", cite, out)
        if self.use_bcp14:
            out = re.sub(BCP14, r"<bcp14>\1</bcp14>", out)
        return out

    def inline(self, children):
        out = []
        stack = []
        for tok in children:
            t = tok.type
            if t == "text":
                out.append(self.text(tok.content))
            elif t == "code_inline":
                out.append(f"<tt>{escape(tok.content)}</tt>")
            elif t == "softbreak":
                out.append("\n")
            elif t == "hardbreak":
                out.append("<br/>")
            elif t == "strong_open":
                out.append("<strong>")
            elif t == "strong_close":
                out.append("</strong>")
            elif t == "em_open":
                out.append("<em>")
            elif t == "em_close":
                out.append("</em>")
            elif t == "link_open":
                href = tok.attrGet("href")
                stack.append(href)
                out.append(f'<eref target="{attr(href)}"' + ">")
            elif t == "link_close":
                stack.pop()
                out.append("</eref>")
            elif t == "html_inline":
                href = re.match(r"<(https?://[^>]+)>", tok.content)
                out.append(f'&lt;<eref target="{attr(href.group(1))}"/>&gt;' if href else escape(tok.content))
            else:
                out.append(escape(tok.content or ""))
        s = "".join(out)
        # autolinks appear as link_open with text equal to href: collapse to bare eref
        s = re.sub(r'<eref target="([^"]+)">\1</eref>', r'<eref target="\1"/>', s)
        return s

    # ---------- blocks ----------
    def blocks(self, tokens):
        """Render a flat list of block tokens to XML."""
        out = []
        i = 0
        while i < len(tokens):
            tok = tokens[i]
            t = tok.type
            if t == "paragraph_open":
                out.append(f"<t>{self.inline(tokens[i + 1].children)}</t>")
                i += 3
                continue
            if t in ("bullet_list_open", "ordered_list_open"):
                j = self.match(tokens, i)
                tag = "ul" if t == "bullet_list_open" else "ol"
                out.append(f"<{tag}>" + self.list_items(tokens[i + 1:j]) + f"</{tag}>")
                i = j + 1
                continue
            if t == "table_open":
                j = self.match(tokens, i)
                out.append(self.table(tokens[i + 1:j]))
                i = j + 1
                continue
            if t in ("fence", "code_block"):
                out.append('<figure><artwork type="ascii-art"><![CDATA[\n' + tok.content.rstrip("\n") + "\n]]></artwork></figure>")
                i += 1
                continue
            if t == "blockquote_open":
                j = self.match(tokens, i)
                out.append("<blockquote>" + self.blocks(tokens[i + 1:j]) + "</blockquote>")
                i = j + 1
                continue
            if t == "hr":
                i += 1
                continue
            raise ValueError(f"unhandled block token {t} at line {tok.map}")
        return "\n".join(out)

    @staticmethod
    def match(tokens, i):
        depth = 0
        for j in range(i, len(tokens)):
            depth += tokens[j].nesting
            if depth == 0:
                return j
        raise ValueError("unbalanced")

    def list_items(self, tokens):
        out = []
        i = 0
        while i < len(tokens):
            if tokens[i].type != "list_item_open":
                raise ValueError(tokens[i].type)
            j = self.match(tokens, i)
            inner = tokens[i + 1:j]
            # tight list: hidden paragraphs -> inline content directly
            if inner and all(tk.hidden for tk in inner if tk.type in ("paragraph_open", "paragraph_close")) and \
                    sum(1 for tk in inner if tk.type == "paragraph_open") == 1 and inner[0].type == "paragraph_open" and len(inner) == 3:
                out.append(f"<li>{self.inline(inner[1].children)}</li>")
            else:
                out.append("<li>" + self.blocks(inner) + "</li>")
            i = j + 1
        return "".join(out)

    def table(self, tokens):
        out = ["<table>"]
        section = None
        for k, tok in enumerate(tokens):
            t = tok.type
            if t == "thead_open":
                out.append("<thead>")
            elif t == "thead_close":
                out.append("</thead>")
            elif t == "tbody_open":
                out.append("<tbody>")
            elif t == "tbody_close":
                out.append("</tbody>")
            elif t == "tr_open":
                out.append("<tr>")
            elif t == "tr_close":
                out.append("</tr>")
            elif t in ("th_open", "td_open"):
                tag = t[:2]
                out.append(f"<{tag}>{self.inline(tokens[k + 1].children)}</{tag}>")
        out.append("</table>")
        return "".join(out)


def split_sections(md_text):
    """Return (abstract_md, [(level, title, body_md)]) from '## ' and '### ' headings."""
    lines = md_text.split("\n")
    start = next(i for i, l in enumerate(lines) if l.strip() == "## Abstract")
    parts = []
    cur = None
    in_fence = False
    for line in lines[start:]:
        if line.startswith("```"):
            in_fence = not in_fence
        m = None if in_fence else re.match(r"^(#{2,4}) (.+)$", line)
        if m:
            cur = [len(m.group(1)), m.group(2).strip(), []]
            parts.append(cur)
        else:
            cur[2].append(line)
    return [(lvl, title, "\n".join(body).strip()) for lvl, title, body in parts]


def clean_title(title):
    title = re.sub(r"^Appendix [A-Z]\.\s*", "", title)
    return re.sub(r"^\d+(\.\d+)*\.\s*", "", title)


def anchor_for(title):
    return "sec-" + re.sub(r"[^a-z0-9]+", "-", clean_title(title).lower()).strip("-")


def parse_reference(entry):
    m = re.match(r"\[([A-Za-z0-9\-]+)\]\s*(.*)$", entry, re.S)
    anchor, rest = m.group(1), " ".join(m.group(2).split())
    url = None
    um = re.search(r"<(https?://[^>]+)>", rest)
    if um:
        url = um.group(1)
        rest = rest[:um.start()].rstrip(" ,.") + rest[um.end():]
    tm = re.search(r'"([^"]+)"', rest)
    authors = rest[:tm.start()].strip().rstrip(",") if tm else ""
    title = tm.group(1).rstrip(",") if tm else rest
    after = rest[tm.end():] if tm else ""
    series = []
    for sm in re.finditer(r"\b(RFC|BCP) (\d+)\b", after):
        series.append((sm.group(1), sm.group(2)))
    dm = re.search(r"\b(draft-[a-z0-9\-]+)\b", after)
    if dm:
        series.append(("Internet-Draft", dm.group(1)))
    date = re.search(r"\b(" + "|".join(MONTHS) + r")?\s*(\d{4})\b", after)
    ref_extra = []
    # organisation / venue text such as "OpenID Foundation Shared Signals Working Group"
    org = re.search(r"OpenID Foundation[^,]*", after)
    x = [f'<reference anchor="{anchor}"' + (f' target="{attr(url)}"' if url else "") + ">", "<front>",
         f"<title>{escape(title)}</title>"]
    x.append(f'<author fullname="{attr(authors)}"/>' if authors else "<author/>")
    if date:
        x.append(f'<date year="{date.group(2)}"' + (f' month="{date.group(1)}"' if date.group(1) else "") + "/>")
    else:
        x.append("<date/>")
    x.append("</front>")
    for name, value in series:
        x.append(f'<seriesInfo name="{name}" value="{value}"/>')
    note = []
    if "work in progress" in after.lower():
        note.append("Work in Progress")
    wm = re.search(r"(draft \d+|revision of [^,]+|issues #[^,]+)", after)
    if wm:
        note.append(wm.group(1))
    if org:
        note.append(org.group(0).strip())
    if note:
        x.append(f"<refcontent>{escape(', '.join(note))}</refcontent>")
    x.append("</reference>")
    return anchor, "\n".join(x)


def reference_entries(body):
    entries = []
    for block in re.split(r"\n\s*\n|\n(?=- \[)", body):
        block = block.strip()
        if block.startswith("- "):
            block = block[2:]
        if block.startswith("["):
            entries.append(block)
    return entries


def main():
    md_path, meta_path, out_path = sys.argv[1:4]
    md_text = open(md_path).read()
    meta = json.load(open(meta_path))
    sections = split_sections(md_text)

    # collect reference anchors first, so citations in the text become xrefs
    anchors = set()
    for lvl, title, body in sections:
        if "References" in title:
            for e in reference_entries(body):
                anchors.add(re.match(r"\[([A-Za-z0-9\-]+)\]", e).group(1))
    conv = Converter(anchors, meta.get("bcp14", True))

    abstract = ""
    middle, back_refs, back_apps = [], [], []
    stack = []  # (level, list) for middle nesting
    ref_mode = None
    for lvl, title, body in sections:
        if title == "Abstract":
            abstract = conv.blocks(conv.md.parse(body))
            continue
        is_ref = "References" in title
        is_app = title.startswith("Appendix")
        if is_ref:
            ref_mode = ref_mode or []
            entries = [parse_reference(e)[1] for e in reference_entries(body)]
            if lvl == 2 and not entries:
                back_refs.append(["wrapper", clean_title(title), []])
            else:
                target = back_refs[-1][2] if (lvl == 3 and back_refs and back_refs[-1][0] == "wrapper") else None
                group = f'<references><name>{escape(clean_title(title))}</name>\n' + "\n".join(entries) + "\n</references>"
                if target is not None:
                    target.append(group)
                else:
                    back_refs.append(["flat", group, None])
            continue
        content = conv.blocks(conv.md.parse(body)) if body else ""
        node = {"lvl": lvl, "title": clean_title(title), "anchor": anchor_for(title), "content": content, "children": []}
        if is_app:
            back_apps.append(node)
            stack = [(lvl, node)]
            continue
        while stack and stack[-1][0] >= lvl:
            stack.pop()
        if stack and not back_apps:
            stack[-1][1]["children"].append(node)
        elif stack and back_apps:
            stack[-1][1]["children"].append(node)
        else:
            middle.append(node)
        stack.append((lvl, node))

    def render(node):
        x = f'<section anchor="{node["anchor"]}"><name>{escape(node["title"])}</name>\n{node["content"]}\n'
        x += "".join(render(c) for c in node["children"])
        return x + "</section>\n"

    refs_xml = []
    for kind, a, b in back_refs:
        if kind == "wrapper":
            refs_xml.append(f"<references><name>{escape(a)}</name>\n" + "\n".join(b) + "\n</references>")
        else:
            refs_xml.append(a)

    d = meta["date"]
    author = meta["author"]
    rfc_attrs = " ".join(f'{k}="{attr(v)}"' for k, v in meta["rfc"].items())
    xml = f"""<?xml version="1.0" encoding="utf-8"?>
<rfc xmlns:xi="http://www.w3.org/2001/XInclude" version="3" {rfc_attrs} tocInclude="true" sortRefs="true" symRefs="true">
<front>
<title abbrev="{attr(meta['abbrev'])}">{escape(meta['title'])}</title>
{f'<seriesInfo name="Internet-Draft" value="{attr(meta["rfc"]["docName"])}"/>' if meta.get('series', True) else ''}
<author initials="{author['initials']}" surname="{author['surname']}" fullname="{author['fullname']}">
<organization>{escape(author['organization'])}</organization>
<address><email>{author['email']}</email><uri>{author.get('uri', '')}</uri></address>
</author>
<date year="{d['year']}" month="{d['month']}" day="{d['day']}"/>
{''.join(f'<area>{escape(a)}</area>' for a in meta.get('area', []))}
{''.join(f'<workgroup>{escape(w)}</workgroup>' for w in meta.get('workgroup', []))}
{''.join(f'<keyword>{escape(k)}</keyword>' for k in meta.get('keywords', []))}
<abstract>
{abstract}
</abstract>
{meta.get('note_xml', '')}
</front>
<middle>
{''.join(render(n) for n in middle)}
</middle>
<back>
{''.join(refs_xml)}
{''.join(render(n) for n in back_apps)}
{meta.get('back_xml', '')}
</back>
</rfc>
"""
    xml = xml.replace('<uri></uri>', '')
    open(out_path, "w").write(xml)


if __name__ == "__main__":
    main()
