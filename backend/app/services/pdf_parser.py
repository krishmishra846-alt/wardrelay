import hashlib
from pathlib import Path
from typing import Tuple, List
import pymupdf as fitz


def compute_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def validate_magic_bytes(data: bytes, content_type: str, filename: str) -> bool:
    ext = Path(filename).suffix.lower()
    if ext == ".pdf" or content_type == "application/pdf":
        return data.startswith(b"%PDF")
    if ext in (".jpg", ".jpeg") or content_type == "image/jpeg":
        return data.startswith(b"\xff\xd8\xff")
    if ext == ".png" or content_type == "image/png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    return False


def extract_pdf_pages(file_bytes: bytes) -> Tuple[List[dict], bool]:
    """Extract text page-by-page using PyMuPDF.

    Returns (pages, is_readable). If pages have negligible text, is_readable is False
    so the UI can surface a manual-review / re-upload path.
    """
    pages: List[dict] = []
    total_chars = 0
    doc = fitz.open(stream=file_bytes, filetype="pdf")
    try:
        for idx, page in enumerate(doc, start=1):
            text = (page.get_text("text") or "").strip()
            total_chars += len(text)
            pages.append(
                {
                    "page": idx,
                    "text": text,
                    "char_count": len(text),
                }
            )
    finally:
        doc.close()

    is_readable = total_chars >= 20
    return pages, is_readable


def build_synthetic_pdf(title: str, lines: List[str]) -> bytes:
    """Create a clean, readable synthetic PDF document using PyMuPDF."""
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    # Header banner
    page.insert_text((50, 56), "NORTHSIDE GENERAL — SYNTHETIC DEMO DOCUMENT", fontsize=10, color=(0.08, 0.49, 0.47))
    page.insert_text((50, 74), "DEMO DATA — NOT FOR CLINICAL USE", fontsize=9, color=(0.75, 0.35, 0.1))
    page.draw_line((50, 86), (545, 86), color=(0.82, 0.88, 0.86), width=1)
    page.insert_text((50, 118), title, fontsize=18, color=(0.1, 0.18, 0.21))

    y = 156
    for line in lines:
        page.insert_text((50, y), line, fontsize=11, color=(0.15, 0.23, 0.26))
        y += 22

    page.draw_line((50, 780), (545, 780), color=(0.82, 0.88, 0.86), width=1)
    page.insert_text((50, 800), "Page 1 of 1 | Synthetic WardRelay AI Fixture", fontsize=9, color=(0.45, 0.52, 0.54))
    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes
