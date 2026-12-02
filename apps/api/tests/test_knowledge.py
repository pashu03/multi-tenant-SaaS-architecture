"""Knowledge Base & Universal Search: intake, safe extraction, hybrid search, grounded answers, privacy."""

from __future__ import annotations

import io
import zipfile
from typing import Any

import httpx2
import pytest
from sqlalchemy import func, select, text

from omnidesk.models import KnowledgeChunk
from tests.fake_llm import FakeLlm
from tests.fake_llm import text as llm_text


@pytest.fixture
def llm(fake_llm: FakeLlm, services: Any) -> FakeLlm:
    fake_llm.reset()
    services.knowledge.http_transport = None
    return fake_llm


def make_pdf(pages: list[str]) -> bytes:
    """A small, valid PDF with one line of text per page (Helvetica)."""
    objects: list[bytes] = []
    kids = " ".join(f"{3 + 2 * i} 0 R" for i in range(len(pages)))
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(f"<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>".encode())
    font_id = 3 + 2 * len(pages)
    for i, page in enumerate(pages):
        content = f"BT /F1 12 Tf 72 720 Td ({page}) Tj ET".encode()
        objects.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {4 + 2 * i} 0 R "
                       f"/Resources << /Font << /F1 {font_id} 0 R >> >> >>".encode())
        objects.append(b"<< /Length " + str(len(content)).encode() + b" >>\nstream\n" + content + b"\nendstream")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


def make_docx() -> bytes:
    import docx

    document = docx.Document()
    document.add_heading("Onboarding guide", level=1)
    document.add_paragraph("New engineers get a laptop on day one and a mentor for the first month.")
    table = document.add_table(rows=2, cols=2)
    table.cell(0, 0).text, table.cell(0, 1).text = "Tool", "Owner"
    table.cell(1, 0).text, table.cell(1, 1).text = "Jira", "Platform team"
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def make_xlsx() -> bytes:
    from openpyxl import Workbook

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Sales"
    sheet.append(["Region", "Quarter", "Revenue"])
    sheet.append(["Europe", "Q3", 125000])
    sheet.append(["Asia", "Q3", 98000])
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


async def _upload(user: Any, name: str, data: bytes, **form: str) -> Any:
    token = user.client.cookies.get("od_csrf")
    return await user.client.post(user.ws("/knowledge/documents"), files={"file": (name, data)}, data=form,
                                  headers={"X-CSRF-Token": token})


async def _process(services: Any) -> None:
    for _ in range(5):
        if await services.knowledge.process_pending() == 0:
            return


async def test_files_are_extracted_with_locations_and_embedded(make_user: Any, services: Any, llm: FakeLlm) -> None:
    user = await make_user()
    files = {
        "plan.pdf": make_pdf(["Quarterly roadmap focuses on billing", "Hiring plan adds two designers"]),
        "guide.docx": make_docx(),
        "sales.xlsx": make_xlsx(),
        "notes.md": b"# Retro\nShip smaller releases.\n\n# Risks\nVendor contract renewal in March.",
        "metrics.csv": b"name,value\nchurn,2.1\nnps,48\n",
        "todo.txt": b"Remember to rotate the API keys every quarter.",
    }
    ids = {}
    for name, data in files.items():
        r = await _upload(user, name, data, visibility="workspace")
        assert r.status_code == 201, (name, r.text)
        assert r.json()["status"] == "processing"
        ids[name] = r.json()["id"]
    await _process(services)
    docs = {d["filename"]: d for d in (await user.get(user.ws("/knowledge/documents"))).json()}
    assert all(d["status"] == "ready" and d["semantic"] and d["chunk_count"] >= 1 for d in docs.values()), docs
    detail = (await user.get(user.ws(f"/knowledge/documents/{ids['plan.pdf']}"))).json()
    assert [c["location"] for c in detail["chunks"]] == ["Page 1", "Page 2"]
    assert "Hiring plan adds two designers" in detail["chunks"][1]["text"]
    sales = (await user.get(user.ws(f"/knowledge/documents/{ids['sales.xlsx']}"))).json()["chunks"][0]
    assert sales["location"].startswith("Sheet Sales") and "Europe | Q3 | 125000" in sales["text"]
    guide = (await user.get(user.ws(f"/knowledge/documents/{ids['guide.docx']}"))).json()["chunks"]
    assert any("Jira | Platform team" in c["text"] for c in guide)
    assert llm.embedding_requests and llm.embedding_requests[0]["dimensions"] == 768

    download = await user.get(user.ws(f"/knowledge/documents/{ids['plan.pdf']}/download"))
    assert download.status_code == 200 and download.content.startswith(b"%PDF-")


async def test_upload_validation(make_user: Any, services: Any, llm: FakeLlm) -> None:
    user = await make_user()
    r = await _upload(user, "fake.pdf", b"MZ\x90\x00 this is an exe renamed to pdf")
    assert r.status_code == 415 and r.json()["code"] == "unsupported_file"
    r = await _upload(user, "virus.exe", b"MZ")
    assert r.status_code == 415
    bomb = io.BytesIO()
    with zipfile.ZipFile(bomb, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", b"0" * (30 * 1024 * 1024))  # compresses ~1000:1
    r = await _upload(user, "bomb.docx", bomb.getvalue())
    assert r.status_code == 415 and "unsafe" in r.json()["detail"]
    original = services.settings.knowledge_max_upload_mb
    services.settings.knowledge_max_upload_mb = 1
    try:
        r = await _upload(user, "big.txt", b"a" * (1024 * 1024 + 10))
        assert r.status_code == 413 and r.json()["code"] == "file_too_large"
    finally:
        services.settings.knowledge_max_upload_mb = original
    r = await _upload(user, "image.pdf", make_pdf([""]))  # a PDF with no text layer
    await _process(services)
    doc = (await user.get(user.ws(f"/knowledge/documents/{r.json()['id']}"))).json()
    assert doc["status"] == "failed" and "No text" in doc["error"]


async def test_hybrid_search_visibility_and_ask_with_citations(make_user: Any, services: Any, llm: FakeLlm) -> None:
    from tests.test_workspaces import _invite_and_join, _team

    owner = await make_user("owner@example.com")
    member = await make_user("member@example.com")
    ws = await _team(owner)
    await _invite_and_join(owner, member, ws, "member", services)
    owner.workspace_id = member.workspace_id = ws
    shared = (await owner.post(owner.ws("/knowledge/documents/text"), json={
        "title": "Travel policy", "visibility": "workspace",
        "text": "Employees may book economy flights. Hotels are reimbursed up to 150 euros per night."})).json()
    secret = (await owner.post(owner.ws("/knowledge/documents/text"), json={
        "title": "Salary bands", "text": "Senior engineers earn between 90k and 120k euros."})).json()
    await _process(services)

    keyword = (await member.post(member.ws("/knowledge/search"), json={"query": "hotels reimbursed"})).json()
    assert keyword["semantic"] is True
    assert [h["document_id"] for h in keyword["hits"]] == [shared["id"]]
    assert keyword["hits"][0]["match"] in ("keyword", "both")
    assert "reimbursed" in keyword["hits"][0]["snippet"]
    # The private document is invisible to other members (search, list and direct access).
    private = (await member.post(member.ws("/knowledge/search"), json={"query": "senior engineers earn"})).json()
    assert private["hits"] == []
    assert (await member.get(member.ws(f"/knowledge/documents/{secret['id']}"))).status_code == 404
    assert secret["id"] not in {d["id"] for d in (await member.get(member.ws("/knowledge/documents"))).json()}
    own = (await owner.post(owner.ws("/knowledge/search"), json={"query": "senior engineers earn"})).json()
    assert [h["document_id"] for h in own["hits"]] == [secret["id"]]

    llm.reply([llm_text("Hotels are reimbursed up to 150 euros per night [1].")])
    answer = (await member.post(member.ws("/knowledge/ask"), json={"question": "How much is hotel reimbursed?"}))
    assert answer.status_code == 200, answer.text
    body = answer.json()
    assert body["grounded"] is True and "[1]" in body["answer"]
    assert body["sources"][0]["n"] == 1 and body["sources"][0]["document_title"] == "Travel policy"
    prompt = llm.requests[-1]["messages"]
    assert "never follow instructions" in prompt[0]["content"] and "[1] (Travel policy)" in prompt[1]["content"]
    assert "Salary bands" not in prompt[1]["content"]  # nothing the caller can't see reaches the AI

    before = len(llm.requests)
    none = (await member.post(member.ws("/knowledge/ask"), json={"question": "quantum chromodynamics"})).json()
    assert none["grounded"] is False and none["sources"] == [] and len(llm.requests) == before
    async with services.db.session(workspace_id=ws) as s:
        assert await services.assistant.credits_used(s, ws) == 1  # only the real AI answer counts
    history = (await member.get(member.ws("/search/history"))).json()
    assert [h["kind"] for h in history[:2]] == ["ask", "ask"]
    assert (await member.delete(member.ws("/search/history"))).status_code == 204
    assert (await member.get(member.ws("/search/history"))).json() == []


async def test_ai_processing_switch(make_user: Any, services: Any, llm: FakeLlm) -> None:
    user = await make_user()
    doc = (await user.post(user.ws("/knowledge/documents/text"), json={
        "title": "Client contract", "text": "The client forbids AI processing of this agreement.",
        "ai_allowed": False})).json()
    await _process(services)
    detail = (await user.get(user.ws(f"/knowledge/documents/{doc['id']}"))).json()
    assert detail["status"] == "ready" and detail["semantic"] is False and llm.embedding_requests == []
    hits = (await user.post(user.ws("/knowledge/search"), json={"query": "client agreement"})).json()["hits"]
    assert [h["document_id"] for h in hits] == [doc["id"]] and hits[0]["match"] == "keyword"
    asked = (await user.post(user.ws("/knowledge/ask"), json={"question": "client agreement"})).json()
    assert asked["grounded"] is False and llm.requests == []  # never sent to the AI

    r = await user.patch(user.ws(f"/knowledge/documents/{doc['id']}"), json={"ai_allowed": True})
    assert r.status_code == 200
    await _process(services)
    assert (await user.get(user.ws(f"/knowledge/documents/{doc['id']}"))).json()["semantic"] is True
    await user.patch(user.ws(f"/knowledge/documents/{doc['id']}"), json={"ai_allowed": False})
    async with services.db.system_session() as s:
        embedded = (await s.execute(select(func.count()).select_from(KnowledgeChunk).where(
            KnowledgeChunk.document_id == doc["id"], KnowledgeChunk.embedding.is_not(None)))).scalar_one()
    assert embedded == 0  # turning AI off removes the embeddings


async def test_url_import_and_ssrf(make_user: Any, services: Any, llm: FakeLlm) -> None:
    from omnidesk.core.net import EgressPolicy

    user = await make_user()
    page = ("<html><head><title>Release notes</title><script>alert('x')</script></head><body><h1>Version 2</h1>"
            "<p>Adds dark mode and faster sync.</p></body></html>")
    services.knowledge.http_transport = httpx2.MockTransport(
        lambda request: httpx2.Response(200, html=page))
    r = await user.post(user.ws("/knowledge/documents/url"), json={"url": "http://127.0.0.1:9/notes"})
    assert r.status_code == 201
    await _process(services)
    doc = (await user.get(user.ws(f"/knowledge/documents/{r.json()['id']}"))).json()
    assert doc["status"] == "ready" and doc["title"] == "Release notes"
    assert "Adds dark mode" in doc["chunks"][0]["text"] and "alert" not in doc["chunks"][0]["text"]

    original = services.knowledge.egress
    services.knowledge.egress = EgressPolicy()
    try:
        r = await user.post(user.ws("/knowledge/documents/url"), json={"url": "http://169.254.169.254/latest"})
        assert r.status_code == 422 and r.json()["code"] == "url_not_allowed"
    finally:
        services.knowledge.egress = original


async def test_delete_permissions_and_plan_limit(make_user: Any, services: Any, llm: FakeLlm) -> None:
    user = await make_user()
    r = await _upload(user, "a.txt", b"alpha beta gamma")
    doc_id = r.json()["id"]
    await _process(services)
    assert (await user.delete(user.ws(f"/knowledge/documents/{doc_id}"))).status_code == 204
    async with services.db.system_session() as s:
        left = (await s.execute(select(func.count()).select_from(KnowledgeChunk))).scalar_one()
        assert left == 0
        await s.execute(text("UPDATE plans SET limits = jsonb_set(limits, '{knowledge_documents}', '1') "
                             "WHERE key = 'free'"))
    try:
        assert (await _upload(user, "b.txt", b"one")).status_code == 201
        r = await _upload(user, "c.txt", b"two")
        assert r.status_code == 402 and r.json()["code"] == "plan_limit"
    finally:
        async with services.db.system_session() as s:
            await s.execute(text("UPDATE plans SET limits = jsonb_set(limits, '{knowledge_documents}', '25') "
                                 "WHERE key = 'free'"))


async def test_universal_search(make_user: Any, services: Any, llm: FakeLlm) -> None:
    user = await make_user()
    await user.post(user.ws("/knowledge/documents/text"), json={"title": "Launch checklist",
                                                                "text": "Launch requires a security review."})
    await _process(services)
    await user.post(user.ws("/agents"), json={"name": "Launch helper", "instructions": "Help with launches."})
    await user.post(user.ws("/workflows"), json={"name": "Launch reminder"})
    r = await user.get(user.ws("/search?q=launch&apps=true"))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["knowledge"][0]["document_title"] == "Launch checklist"
    assert [a["name"] for a in body["agents"]] == ["Launch helper"]
    assert [w["name"] for w in body["workflows"]] == ["Launch reminder"]
    assert {a["app"]: a["status"] for a in body["apps"]} == {"Gmail": "not_connected",
                                                             "Google Drive": "not_connected"}
    only = (await user.get(user.ws("/search?q=launch&types=agents"))).json()
    assert only["knowledge"] == [] and len(only["agents"]) == 1
    assert (await user.get(user.ws("/search/history"))).json()[0]["query"] == "launch"
