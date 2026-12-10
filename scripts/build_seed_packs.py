#!/usr/bin/env python3
from __future__ import annotations

import json
import os
import re
import subprocess
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

ROOT = Path("/home/antigravity/kaoshibao")
PUBLIC = ROOT / "public"
SEED_DIR = PUBLIC / "seed"
MATH_FIGS_DIR = PUBLIC / "math-figs"
CONTENT_IMAGES_DIR = PUBLIC / "content-images"

FLC_ZIP = Path("/tmp/drive_inspect/flc.zip")
DERIV_ZIP = Path("/tmp/drive_inspect/deriv.zip")
CS408_JS_CACHE = Path("/tmp/drive_inspect/408_questions.js")
CS408_BUNDLE_URL = "https://zhenti.beokayy.club/assets/questions-D4Y7Q5Dr-q2241-8557ed6.js"
CS408_ORIGIN = "https://zhenti.beokayy.club"

PACK_VERSION = "v2_math618_408_846"


def clean_tag(raw: str) -> str:
    return "/".join(part.strip() for part in str(raw).split("/") if part.strip())


def extract_choice_letter(ans_text: str) -> str:
    s = ans_text.strip()
    m = re.match(r"^(?:答案\s*[：:]\s*)?(?:选\s*)?([A-D])\b", s)
    if m:
        return m.group(1)
    m = re.match(r"^\(?([A-D])\)?(?:[（(、.\s]|$)", s)
    if m:
        return m.group(1)
    m = re.search(r"(?:对应|选|最接近项)\s*([A-D])\b", s)
    if m:
        return m.group(1)
    m = re.search(r"([A-D])\s*）?$", s)
    if m:
        return m.group(1)
    return "A"


def render_flc_pdfs(flc_zip_path: Path) -> set[str]:
    out_dir = MATH_FIGS_DIR / "calc_flc"
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp_pdf_dir = Path("/tmp/drive_inspect/flc_pdfs")
    tmp_pdf_dir.mkdir(parents=True, exist_ok=True)

    pdf_tasks: list[tuple[str, Path, Path]] = []
    with zipfile.ZipFile(flc_zip_path) as z:
        for name in z.namelist():
            if name.startswith("diagrams/") and name.endswith(".pdf"):
                base = Path(name).stem  # e.g. q003_fig
                pdf_path = tmp_pdf_dir / f"{base}.pdf"
                png_path = out_dir / f"{base}.png"
                if not png_path.exists() or png_path.stat().st_size == 0:
                    pdf_path.write_bytes(z.read(name))
                    pdf_tasks.append((base, pdf_path, png_path))

    def convert_one(item: tuple[str, Path, Path]) -> str:
        base, pdf_path, png_path = item
        prefix = str(out_dir / base)
        subprocess.run(
            ["pdftocairo", "-png", "-r", "150", "-singlefile", str(pdf_path), prefix],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if not png_path.exists() or png_path.stat().st_size == 0:
            raise RuntimeError(f"Failed rendering {pdf_path}")
        return base

    if pdf_tasks:
        with ThreadPoolExecutor(max_workers=8) as pool:
            futs = [pool.submit(convert_one, t) for t in pdf_tasks]
            for f in as_completed(futs):
                f.result()

    return {p.stem for p in out_dir.glob("*.png") if p.stat().st_size > 0}


def extract_deriv_figs(deriv_zip_path: Path) -> dict[str, str]:
    out_dir = MATH_FIGS_DIR / "calc_deriv"
    out_dir.mkdir(parents=True, exist_ok=True)
    mapping: dict[str, str] = {}
    with zipfile.ZipFile(deriv_zip_path) as z:
        for name in z.namelist():
            if name.startswith("figs/calc_deriv/") and name.lower().endswith((".png", ".jpg", ".jpeg", ".svg")):
                fname = Path(name).name
                target = out_dir / fname
                target.write_bytes(z.read(name))
                mapping[name] = f"/math-figs/calc_deriv/{fname}"
    return mapping


def build_math_pack(
    zip_path: Path,
    bank_id: str,
    bank_name: str,
    bank_desc: str,
    rendered_flc_figs: set[str] | None = None,
    deriv_fig_map: dict[str, str] | None = None,
    base_ts: int = 1765200000000,
) -> dict[str, Any]:
    with zipfile.ZipFile(zip_path) as z:
        mf = json.loads(z.read("chapter_manifest.json").decode("utf-8"))
        short_name = mf.get("short_name", "高数专题")

        bank = {
            "id": bank_id,
            "name": bank_name,
            "description": bank_desc,
            "category": "高等数学",
            "color": "#2563EB",
            "createdAt": base_ts,
            "updatedAt": base_ts,
        }

        questions: list[dict[str, Any]] = []
        seq_to_qid: dict[int, str] = {}
        raw_conn_pairs: list[tuple[int, int, str, str]] = []

        for idx, q in enumerate(mf["questions"]):
            seq = int(q["seq_in_workbook"])
            qid = f"{bank_id}_q{seq:03d}"
            seq_to_qid[seq] = qid

            raw_sol = json.loads(z.read(f"solutions/q{seq:03d}.json").decode("utf-8"))
            sol = (
                raw_sol["solutions"][0]
                if "solutions" in raw_sol and isinstance(raw_sol["solutions"], list) and raw_sol["solutions"]
                else raw_sol
            )

            q_type_cn = q.get("question_type", "解答题")
            if q_type_cn == "选择题":
                q_type = "single"
            elif q_type_cn == "填空题":
                q_type = "fill"
            else:
                q_type = "short"

            # Options
            options: list[dict[str, str]] = []
            raw_opts = q.get("options")
            if isinstance(raw_opts, dict):
                for lbl in sorted(raw_opts.keys()):
                    options.append({"label": str(lbl).strip().upper(), "content": str(raw_opts[lbl]).strip()})
            elif isinstance(raw_opts, list):
                for i, val in enumerate(raw_opts):
                    options.append({"label": chr(65 + i), "content": str(val).strip()})

            # Answer
            raw_ans = str(sol.get("answer", "")).strip()
            extra_ans_note = ""
            if q_type == "single":
                letter = extract_choice_letter(raw_ans)
                final_ans: str | list[str] = letter
                if len(raw_ans) > 2 and not re.match(r"^[A-D]$", raw_ans):
                    extra_ans_note = raw_ans
            elif q_type == "fill":
                final_ans = [raw_ans] if raw_ans else [""]
            else:
                final_ans = raw_ans

            # Stem
            book = str(q.get("book", "")).strip()
            raw_stem = str(q.get("stem", "")).strip()
            for img_rel, url in (deriv_fig_map or {}).items():
                raw_stem = raw_stem.replace(f"]({img_rel})", f"]({url})")
            stem_parts = [f"**[第 {seq} 题 · {book}]** {raw_stem}"]
            for img_rel in q.get("images") or []:
                url = (deriv_fig_map or {}).get(img_rel)
                if url and url not in raw_stem:
                    stem_parts.append(f"\n\n![原题配图]({url})")
            stem = "".join(stem_parts)

            # Analysis
            ana_sections: list[str] = []
            if q.get("source_raw"):
                ana_sections.append(f"**【来源：{q['source_raw']}】**")
            if extra_ans_note:
                ana_sections.append(f"> **答案与勘误说明**：{extra_ans_note}")
            if sol.get("key_idea"):
                ana_sections.append(f"### 题眼与核心思路\n\n{str(sol['key_idea']).strip()}")

            # Diagram image for FLC
            fig_stem = f"q{seq:03d}_fig"
            if rendered_flc_figs and fig_stem in rendered_flc_figs:
                caption = ""
                for d in sol.get("diagrams") or []:
                    if isinstance(d, dict) and d.get("caption"):
                        caption = str(d["caption"]).strip()
                        break
                diag_md = f"### 几何图解\n\n![题 {seq} 几何图解](/math-figs/calc_flc/{fig_stem}.png)"
                if caption:
                    diag_md += f"\n\n*{caption}*"
                ana_sections.append(diag_md)

            for m_obj in sol.get("methods") or []:
                lbl = str(m_obj.get("label", "解法")).strip()
                title = str(m_obj.get("title", "")).strip()
                heading = f"{lbl}：{title}" if title else lbl
                steps = str(m_obj.get("steps", "")).strip()
                if steps:
                    ana_sections.append(f"### {heading}\n\n{steps}")

            if sol.get("pitfalls"):
                ana_sections.append(f"### 易错点与排雷\n\n{str(sol['pitfalls']).strip()}")

            conn_text = str(sol.get("connections", "")).strip()
            if conn_text:
                ana_sections.append(f"### 关联母题与延伸\n\n{conn_text}")
                # Extract up to 3 cross-referenced question numbers
                refs = []
                for ref_str in re.findall(r"#(\d+)", conn_text):
                    ref_seq = int(ref_str)
                    if ref_seq != seq and ref_seq not in refs:
                        refs.append(ref_seq)
                    if len(refs) >= 3:
                        break
                for ref_seq in refs:
                    kind = (
                        "prerequisite"
                        if any(k in conn_text for k in ("前置", "基础母题", "先修"))
                        else "similar"
                    )
                    raw_conn_pairs.append((seq, ref_seq, kind, f"与第 #{ref_seq} 题解题关联"))

            cat = str(q.get("category", "")).strip()
            subcat = str(q.get("subcategory", "")).strip()
            tags = []
            if cat and subcat:
                tags.append(clean_tag(f"高等数学/{short_name}/{cat}/{subcat}"))
            elif cat:
                tags.append(clean_tag(f"高等数学/{short_name}/{cat}"))
            if book:
                tags.append(clean_tag(f"教辅/{book}"))

            questions.append(
                {
                    "id": qid,
                    "bankId": bank_id,
                    "type": q_type,
                    "stem": stem,
                    "options": options,
                    "answer": final_ans,
                    "analysis": "\n\n".join(ana_sections),
                    "tags": tags,
                    "difficulty": 2 if q_type == "short" else 1,
                    "source": q.get("source_raw", ""),
                    "orderIndex": idx,
                    "createdAt": base_ts + idx,
                    "updatedAt": base_ts + idx,
                }
            )

        # Build deduplicated bidirectional relations
        seen_edges: set[tuple[str, str]] = set()
        relations: list[dict[str, Any]] = []
        for src_seq, tgt_seq, kind, note in raw_conn_pairs:
            src_id = seq_to_qid.get(src_seq)
            tgt_id = seq_to_qid.get(tgt_seq)
            if not src_id or not tgt_id or src_id == tgt_id:
                continue
            pair = (min(src_id, tgt_id), max(src_id, tgt_id))
            if pair in seen_edges:
                continue
            seen_edges.add(pair)
            relations.append(
                {
                    "id": f"rel_{bank_id}_{src_seq:03d}_{tgt_seq:03d}",
                    "sourceId": src_id,
                    "targetId": tgt_id,
                    "kind": kind,
                    "note": note,
                    "createdAt": base_ts,
                }
            )

        return {
            "banks": [bank],
            "questions": questions,
            "relations": relations,
        }


def fetch_408_bundle() -> dict[str, Any]:
    if CS408_JS_CACHE.exists() and CS408_JS_CACHE.stat().st_size > 100_000:
        js = CS408_JS_CACHE.read_text(encoding="utf-8")
    else:
        req = urllib.request.Request(CS408_BUNDLE_URL, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            js = r.read().decode("utf-8")
        CS408_JS_CACHE.parent.mkdir(parents=True, exist_ok=True)
        CS408_JS_CACHE.write_text(js, encoding="utf-8")

    return json.loads(js[js.find("{") : js.rfind(";export{")])


def download_408_images(refs: set[str]) -> None:
    CONTENT_IMAGES_DIR.mkdir(parents=True, exist_ok=True)

    def fetch_one(rel_path: str) -> str:
        rel_clean = rel_path.lstrip("/")
        fname = Path(rel_clean).name
        dest = CONTENT_IMAGES_DIR / fname
        if dest.exists() and dest.stat().st_size > 0:
            return rel_path
        url = f"{CS408_ORIGIN}/{rel_clean}"
        last_err: Exception | None = None
        for attempt in range(5):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=25) as r:
                    data = r.read()
                if not data:
                    raise RuntimeError(f"Empty response for {url}")
                dest.write_bytes(data)
                return rel_path
            except Exception as e:
                last_err = e
                time.sleep(0.8 * (attempt + 1))
        raise RuntimeError(f"Failed downloading {url}: {last_err}")

    done_cnt = 0
    total_cnt = len(refs)
    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(fetch_one, r) for r in sorted(refs)]
        for f in as_completed(futs):
            f.result()
            done_cnt += 1
            if done_cnt % 25 == 0 or done_cnt == total_cnt:
                print(f"   408 images verified: {done_cnt}/{total_cnt}")


def transform_parallel_code(text: str) -> str:
    def repl(match: re.Match[str]) -> str:
        inner = match.group(1).strip()
        parts = re.split(r"\n---\n", inner, maxsplit=1)
        if len(parts) == 2:
            left, right = parts[0].strip(), parts[1].strip()
            return f"\n```cpp\n{left}\n```\n\n```cpp\n{right}\n```\n"
        return f"\n```cpp\n{inner}\n```\n"

    return re.sub(r":::parallel-code\s*\n([\s\S]*?)\n:::", repl, text)


def split_408_choice_body(body: str) -> tuple[str, list[dict[str, str]]]:
    # Special case: :::image-grid containing 4 option images (e.g. 2010-03)
    grid_match = re.search(r":::image-grid\s*\n([\s\S]*?)\n:::", body)
    if grid_match:
        img_lines = [ln.strip() for ln in grid_match.group(1).splitlines() if ln.strip()]
        stem = (body[: grid_match.start()] + body[grid_match.end() :]).strip()
        opts = [{"label": chr(65 + i), "content": img} for i, img in enumerate(img_lines[:4])]
        return transform_parallel_code(stem), opts

    # Standard A. / B. / C. / D. split
    m_a = re.search(r"(?:^|\n)A\.\s+", body)
    if not m_a:
        return transform_parallel_code(body.strip()), []

    stem = body[: m_a.start()].strip()
    opts_block = body[m_a.start() :].strip()
    chunks = re.split(r"(?:^|\n)(?=[A-D]\.\s+)", opts_block)
    options: list[dict[str, str]] = []
    for ch in chunks:
        ch = ch.strip()
        m_opt = re.match(r"^([A-D])\.\s+([\s\S]+)$", ch)
        if m_opt:
            options.append({"label": m_opt.group(1), "content": m_opt.group(2).strip()})
    return transform_parallel_code(stem), options


def build_408_pack(base_ts: int = 1765250000000) -> dict[str, Any]:
    data = fetch_408_bundle()
    papers = sorted(data["papers"], key=lambda p: int(p["year"]), reverse=True)

    all_imgs: set[str] = set()
    for p in papers:
        for q in p["questions"]:
            for im in q.get("imageRefs") or []:
                all_imgs.add(im)
            for im in q.get("answerImageRefs") or []:
                all_imgs.add(im)

    print(f"Downloading/verifying {len(all_imgs)} 408 images...")
    download_408_images(all_imgs)

    banks: list[dict[str, Any]] = []
    questions: list[dict[str, Any]] = []

    for p_idx, paper in enumerate(papers):
        year = int(paper["year"])
        bank_id = f"bank_408_{year}"
        qs = paper["questions"]
        val = paper.get("validation", {})
        type_counts = val.get("typeCounts", {})
        choice_cnt = type_counts.get("choice", sum(1 for x in qs if x.get("type") == "choice"))
        comp_cnt = type_counts.get("comprehensive", len(qs) - choice_cnt)

        banks.append(
            {
                "id": bank_id,
                "name": f"{year}年 408 考研真题",
                "description": f"BOK408 档案室历年真题 · 选择题 {choice_cnt} 题 + 综合应用题 {comp_cnt} 题（共 {len(qs)} 题 · 含知识点与 B 站讲解链接）",
                "category": "408 历年真题",
                "color": "#10B981",
                "createdAt": base_ts + p_idx * 1000,
                "updatedAt": base_ts + p_idx * 1000,
            }
        )

        for q_idx, q in enumerate(qs):
            qid = f"q408_{q['id']}"
            num = int(q["number"])
            subject = str(q.get("subject", "计算机408")).strip()
            points = q.get("points")
            raw_tags = [str(t).strip() for t in (q.get("tags") or []) if str(t).strip()]
            video_url = str(q.get("videoUrl") or "").strip()
            raw_body = str(q.get("body") or "").strip()
            raw_answer = str(q.get("answer") or "").strip()

            tags = [clean_tag(f"408/{subject}/{t}") for t in raw_tags] or [clean_tag(f"408/{subject}")]
            tags.append(f"408年份/{year}年")

            meta_line = f"**[{year}年 第 {num} 题 · {subject}" + (f" · {points}分" if points else "") + "]**"

            if q.get("type") == "choice":
                stem_body, options = split_408_choice_body(raw_body)
                stem = f"{meta_line} {stem_body}"
                letter = extract_choice_letter(raw_answer)

                ana_parts = [f"**所属科目**：{subject}" + (f"（{points} 分）" if points else "")]
                if raw_tags:
                    ana_parts.append(f"**考察知识点**：{'、'.join(raw_tags)}")
                if video_url:
                    ana_parts.append(f"**视频精讲**：[前往 B 站观看本题解析视频]({video_url})")

                questions.append(
                    {
                        "id": qid,
                        "bankId": bank_id,
                        "type": "single",
                        "stem": stem,
                        "options": options,
                        "answer": letter,
                        "analysis": "\n\n".join(ana_parts),
                        "tags": tags,
                        "difficulty": 1 if num <= 20 else 2,
                        "source": f"{year}年408真题 第{num}题",
                        "orderIndex": q_idx,
                        "createdAt": base_ts + p_idx * 1000 + q_idx,
                        "updatedAt": base_ts + p_idx * 1000 + q_idx,
                    }
                )
            else:
                stem = f"{meta_line}\n\n{transform_parallel_code(raw_body)}"
                formatted_answer = transform_parallel_code(raw_answer)
                ana_parts = [f"**所属科目**：{subject}" + (f"（{points} 分）" if points else "")]
                if raw_tags:
                    ana_parts.append(f"**考察知识点**：{'、'.join(raw_tags)}")
                ana_parts.append(f"### 参考评分与解答\n\n{formatted_answer}")
                if video_url:
                    ana_parts.append(f"**视频精讲**：[前往 B 站观看本题解析视频]({video_url})")

                questions.append(
                    {
                        "id": qid,
                        "bankId": bank_id,
                        "type": "short",
                        "stem": stem,
                        "options": [],
                        "answer": formatted_answer,
                        "analysis": "\n\n".join(ana_parts),
                        "tags": tags,
                        "difficulty": 3,
                        "source": f"{year}年408真题 第{num}题",
                        "orderIndex": q_idx,
                        "createdAt": base_ts + p_idx * 1000 + q_idx,
                        "updatedAt": base_ts + p_idx * 1000 + q_idx,
                    }
                )

    return {
        "banks": banks,
        "questions": questions,
        "relations": [],
    }


def validate_all(packs: list[dict[str, Any]]) -> tuple[int, int]:
    total_banks = 0
    total_questions = 0
    for pack in packs:
        total_banks += len(pack["banks"])
        for q in pack["questions"]:
            total_questions += 1
            assert q["stem"].strip(), f"Empty stem in {q['id']}"
            assert ":::" not in q["stem"], f"Unreplaced directive in stem {q['id']}"
            assert ":::" not in q["analysis"], f"Unreplaced directive in analysis {q['id']}"
            if q["type"] == "single":
                assert len(q["options"]) >= 4, f"Missing options in {q['id']}: {q['options']}"
                assert q["answer"] in ("A", "B", "C", "D"), f"Bad single answer in {q['id']}: {q['answer']}"
            elif q["type"] == "fill":
                assert isinstance(q["answer"], list) and q["answer"][0].strip(), f"Empty fill answer in {q['id']}"
            else:
                assert str(q["answer"]).strip(), f"Empty short answer in {q['id']}"

            # Verify every image reference is valid and local images exist on disk
            for txt in [q["stem"], q["analysis"], *(o["content"] for o in q["options"])]:
                for url in re.findall(r"!\[[^\]]*\]\(([^)]+)\)", txt):
                    assert url.startswith(("/", "http://", "https://", "data:")), f"Relative/bad image URL {url} in {q['id']}"
                    if url.startswith(("/content-images/", "/math-figs/")):
                        disk_file = PUBLIC / url.lstrip("/")
                        assert disk_file.exists() and disk_file.stat().st_size > 0, f"Missing local image {disk_file} for {q['id']}"

    return total_banks, total_questions


def main() -> None:
    SEED_DIR.mkdir(parents=True, exist_ok=True)

    print("1. Rendering FLC diagram PDFs -> PNG...")
    flc_figs = render_flc_pdfs(FLC_ZIP)
    print(f"   Rendered {len(flc_figs)} FLC diagrams")

    print("2. Extracting DERIV original question figures...")
    deriv_figs = extract_deriv_figs(DERIV_ZIP)
    print(f"   Extracted {len(deriv_figs)} DERIV figures")

    print("3. Building Math FLC pack...")
    flc_pack = build_math_pack(
        FLC_ZIP,
        bank_id="bank_math_flc_220",
        bank_name="函数极限与连续（三大教辅·220题）",
        bank_desc="《张宇基础30讲》(80题) +《李林880题》(56题) +《张宇1000题》(84题) · 11大类23小类 · 含多解精讲、80张几何图解与母题关联",
        rendered_flc_figs=flc_figs,
        base_ts=1765100000000,
    )

    print("4. Building Math DERIV pack...")
    deriv_pack = build_math_pack(
        DERIV_ZIP,
        bank_id="bank_math_deriv_398",
        bank_name="一元微分与导数（三大教辅·398题）",
        bank_desc="《张宇基础30讲》+《李林880题》+《张宇1000题》· 14大类33小类 · 含多解精讲、原题配图、排雷与母题关联",
        deriv_fig_map=deriv_figs,
        base_ts=1765200000000,
    )

    print("5. Building 408 Past Exams pack (2009-2026)...")
    cs408_pack = build_408_pack(base_ts=1765300000000)

    print("6. Validating all generated data and image paths...")
    total_banks, total_questions = validate_all([flc_pack, deriv_pack, cs408_pack])
    print(f"   VALIDATED: {total_banks} banks, {total_questions} questions!")

    (SEED_DIR / "math_flc.json").write_text(json.dumps(flc_pack, ensure_ascii=False), encoding="utf-8")
    (SEED_DIR / "math_deriv.json").write_text(json.dumps(deriv_pack, ensure_ascii=False), encoding="utf-8")
    (SEED_DIR / "cs408_2009_2026.json").write_text(json.dumps(cs408_pack, ensure_ascii=False), encoding="utf-8")

    catalog = {
        "version": PACK_VERSION,
        "totalBanks": total_banks,
        "totalQuestions": total_questions,
        "packs": [
            "/seed/math_flc.json",
            "/seed/math_deriv.json",
            "/seed/cs408_2009_2026.json",
        ],
    }
    (SEED_DIR / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")

    for fname in ["catalog.json", "math_flc.json", "math_deriv.json", "cs408_2009_2026.json"]:
        sz = (SEED_DIR / fname).stat().st_size
        print(f"   Wrote public/seed/{fname}: {sz / 1024:.1f} KB")


if __name__ == "__main__":
    main()
