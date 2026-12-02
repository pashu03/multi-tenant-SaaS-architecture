"""Turning uploads into searchable text: type detection, safe extraction, and chunking.

Only text is extracted. Nothing in a document is executed (no macros, scripts or links followed).
Type is decided by content (magic bytes / archive layout), never by the file name alone, and ZIP-based
formats are checked against decompression bombs before they are opened.
"""

from __future__ import annotations

import csv
import io
import re
import zipfile
from dataclasses import dataclass
from html.parser import HTMLParser

MAX_SECTIONS_CHARS = 3_000_000
MAX_PDF_PAGES = 1000
MAX_SHEET_CELLS = 300_000
ZIP_MAX_UNCOMPRESSED = 200 * 1024 * 1024
ZIP_MAX_ENTRIES = 5000
ZIP_MAX_RATIO = 200
CHUNK_CHARS = 1500
CHUNK_OVERLAP = 200
MAX_CHUNKS = 3000

KINDS = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "csv": "text/csv",
    "md": "text/markdown",
    "txt": "text/plain",
}


class ExtractionError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class Section:
    location: str | None
    text: str


@dataclass(frozen=True)
class Chunk:
    ordinal: int
    location: str | None
    text: str


def _check_zip(data: bytes, required: str) -> None:
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise ExtractionError("unsupported_file", "The file is damaged or isn't a real Office document.") from exc
    with archive:
        infos = archive.infolist()
        if len(infos) > ZIP_MAX_ENTRIES:
            raise ExtractionError("unsupported_file", "The document has too many internal parts.")
        total = sum(i.file_size for i in infos)
        packed = max(1, sum(i.compress_size for i in infos))
        if total > ZIP_MAX_UNCOMPRESSED or total / packed > ZIP_MAX_RATIO:
            raise ExtractionError("unsupported_file", "The document expands to an unsafe size.")
        if required not in archive.namelist():
            raise ExtractionError("unsupported_file", "The file isn't the Office document its name suggests.")


def _decode_text(data: bytes) -> str:
    if b"\x00" in data[:8192]:
        raise ExtractionError("unsupported_file", "This looks like a binary file, not text.")
    for encoding in ("utf-8-sig", "utf-16"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1")


def detect(filename: str, data: bytes) -> str:
    """Return the document kind (`pdf`, `docx`, …) or raise ExtractionError."""
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in KINDS:
        raise ExtractionError("unsupported_file", "Supported files: PDF, Word (.docx), Excel (.xlsx), CSV, "
                                                  "Markdown and plain text.")
    if ext == "pdf":
        if not data.startswith(b"%PDF-"):
            raise ExtractionError("unsupported_file", "The file isn't a real PDF.")
    elif ext == "docx":
        _check_zip(data, "word/document.xml")
    elif ext == "xlsx":
        _check_zip(data, "xl/workbook.xml")
    else:
        _decode_text(data)
    return ext


def _pdf(data: bytes) -> list[Section]:
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ExtractionError("unsupported_file", "The PDF is password-protected.")
        sections = []
        for number, page in enumerate(reader.pages[:MAX_PDF_PAGES], start=1):
            text = page.extract_text() or ""
            if text.strip():
                sections.append(Section(f"Page {number}", text))
        return sections
    except PdfReadError as exc:
        raise ExtractionError("unsupported_file", "The PDF couldn't be read.") from exc


def _docx(data: bytes) -> list[Section]:
    import docx

    document = docx.Document(io.BytesIO(data))
    sections: list[Section] = []
    heading, lines = None, []
    for paragraph in document.paragraphs:
        text = paragraph.text.strip()
        if not text:
            continue
        if (paragraph.style is not None and (paragraph.style.name or "").lower().startswith("heading")):
            if lines:
                sections.append(Section(heading, "\n".join(lines)))
            heading, lines = text[:100], [text]
        else:
            lines.append(text)
    if lines:
        sections.append(Section(heading, "\n".join(lines)))
    for index, table in enumerate(document.tables, start=1):
        rows = [" | ".join(cell.text.strip() for cell in row.cells) for row in table.rows]
        if rows:
            sections.append(Section(f"Table {index}", "\n".join(rows)))
    return sections


def _xlsx(data: bytes) -> list[Section]:
    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    sections: list[Section] = []
    cells = 0
    try:
        for sheet in workbook.worksheets:
            rows = []
            for row in sheet.iter_rows(values_only=True):
                cells += len(row)
                if cells > MAX_SHEET_CELLS:
                    break
                values = ["" if v is None else str(v) for v in row]
                if any(values):
                    rows.append(" | ".join(values).rstrip(" |"))
            sections += _row_sections(f"Sheet {sheet.title}", rows)
            if cells > MAX_SHEET_CELLS:
                break
    finally:
        workbook.close()
    return sections


def _row_sections(label: str, rows: list[str], per: int = 40) -> list[Section]:
    """Rows grouped in blocks; the header row is repeated so every block stands on its own."""
    if not rows:
        return []
    header, body = rows[0], rows[1:]
    if not body:
        return [Section(label, header)]
    out = []
    for start in range(0, len(body), per):
        block = body[start:start + per]
        out.append(Section(f"{label}, rows {start + 2}-{start + 1 + len(block)}", "\n".join([header, *block])))
    return out


def _csv(data: bytes) -> list[Section]:
    text = _decode_text(data)
    try:
        dialect = csv.Sniffer().sniff(text[:4096])
    except csv.Error:
        dialect = csv.excel  # type: ignore[assignment]
    rows = [" | ".join(r) for r in csv.reader(io.StringIO(text), dialect) if any(c.strip() for c in r)]
    return _row_sections("Rows", rows)


def _markdown(data: bytes) -> list[Section]:
    text = _decode_text(data)
    sections: list[Section] = []
    heading, lines = None, []
    for line in text.splitlines():
        match = re.match(r"^#{1,6}\s+(.*)", line)
        if match:
            if "\n".join(lines).strip():
                sections.append(Section(heading, "\n".join(lines)))
            heading, lines = match.group(1).strip()[:100], [line]
        else:
            lines.append(line)
    if "\n".join(lines).strip():
        sections.append(Section(heading, "\n".join(lines)))
    return sections


def extract(kind: str, data: bytes) -> list[Section]:
    if kind == "pdf":
        sections = _pdf(data)
    elif kind == "docx":
        sections = _docx(data)
    elif kind == "xlsx":
        sections = _xlsx(data)
    elif kind == "csv":
        sections = _csv(data)
    elif kind == "md":
        sections = _markdown(data)
    else:
        sections = [Section(None, _decode_text(data))]
    return _cap(sections)


def _cap(sections: list[Section]) -> list[Section]:
    out, total = [], 0
    for section in sections:
        text = section.text.strip()
        if not text:
            continue
        out.append(Section(section.location, text[: max(0, MAX_SECTIONS_CHARS - total)]))
        total += len(text)
        if total >= MAX_SECTIONS_CHARS:
            break
    if not out:
        raise ExtractionError("no_text", "No text could be found in this document (scanned images aren't "
                                         "supported yet).")
    return out


class _HtmlText(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "template", "iframe", "head"}
    BLOCK = {"p", "div", "section", "article", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "pre",
             "blockquote", "header", "footer", "main", "table", "ul", "ol"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.title = ""
        self._skip = 0
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "title":
            self._in_title = True
        if tag in self.SKIP:
            self._skip += 1
        elif tag in self.BLOCK:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self._in_title = False
        if tag in self.SKIP and self._skip:
            self._skip -= 1
        elif tag in self.BLOCK:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data
        if not self._skip:
            self.parts.append(data)


def html_to_text(html: str) -> tuple[str, str]:
    """Return (title, readable text) from an HTML page."""
    parser = _HtmlText()
    parser.feed(html)
    text = re.sub(r"[ \t\r\f\v]+", " ", "".join(parser.parts))
    text = re.sub(r"\n\s*\n+", "\n\n", text).strip()
    return " ".join(parser.title.split())[:200], text


def chunk(sections: list[Section]) -> list[Chunk]:
    """Split sections into ~1500-character passages on paragraph/sentence boundaries, with overlap."""
    chunks: list[Chunk] = []
    for section in sections:
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n", section.text) if p.strip()]
        pieces: list[str] = []
        for paragraph in paragraphs:
            while len(paragraph) > CHUNK_CHARS:  # a very long paragraph: cut at a sentence end when possible
                cut = paragraph.rfind(". ", 0, CHUNK_CHARS)
                cut = cut + 1 if cut > CHUNK_CHARS // 2 else CHUNK_CHARS
                pieces.append(paragraph[:cut].strip())
                paragraph = paragraph[cut:].strip()
            if paragraph:
                pieces.append(paragraph)
        current = ""
        for piece in pieces:
            if current and len(current) + len(piece) + 2 > CHUNK_CHARS:
                chunks.append(Chunk(len(chunks), section.location, current))
                current = current[-CHUNK_OVERLAP:].split(" ", 1)[-1] + "\n\n" + piece
            else:
                current = f"{current}\n\n{piece}" if current else piece
            if len(chunks) >= MAX_CHUNKS:
                return chunks
        if current.strip():
            chunks.append(Chunk(len(chunks), section.location, current.strip()))
    return chunks[:MAX_CHUNKS]
