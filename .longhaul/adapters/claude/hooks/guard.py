#!/usr/bin/env python3
"""PreToolUse guard: workers must not write protected paths; nobody but a human edits SPEC.md and sources/.
Duplicated in scripts/verify (protected-paths) for harnesses without hooks.
Bash: workers and reviewers run nothing in the background (it outlives them and nobody reads it);
nobody removes Docker resources of other projects on a shared machine; with verify = "ci" nobody runs the heavy
([heavy] of .longhaul/verify.toml: Playwright, `scripts/verify --local`) outside CI — it goes to CI.
A worker writes only inside its own worktree."""
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(os.environ.get("CLAUDE_PROJECT_DIR", Path(__file__).resolve().parents[4]))
sys.path.insert(0, str(ROOT / "scripts"))
from lhlib import HUMAN_ONLY, project_conf, under, verify_mode, worker_may_not_write  # noqa: E402

data = json.load(sys.stdin)
if os.environ.get("LONGHAUL_HOOK_LOG"):
    with open(os.environ["LONGHAUL_HOOK_LOG"], "a") as f:
        f.write(json.dumps(data, ensure_ascii=False) + "\n")
inp = data.get("tool_input") or {}
role = data.get("agent_type") or ""
if not role and not os.environ.get("LONGHAUL_ROLE"):  # the lead acts: the board shows how long ago (wake.mjs)
    try:
        (ROOT / ".longhaul" / "tmp").mkdir(parents=True, exist_ok=True)
        (ROOT / ".longhaul" / "tmp" / "lead.active").touch()
    except OSError:
        pass


def deny(msg):
    print(f"Longhaul: {msg}", file=sys.stderr)
    sys.exit(2)


def npm_bodies(cmd, cwd):
    """Bodies of the package.json scripts a command runs (`npm test`, `npm run -s e2e`, `pnpm e2e`), nested ones too:
    `npm test` may start Playwright."""
    f = Path(cwd) / "package.json"
    try:
        scripts = json.loads((f if f.is_file() else ROOT / "package.json").read_text()).get("scripts") or {}
    except (OSError, ValueError, AttributeError):
        return []
    out, todo = [], [cmd]
    while todo and len(out) < 20:
        for name in re.findall(r"\b(?:npm|pnpm|yarn)\s+(?:-\S+\s+)*(?:run(?:-script)?\s+(?:-\S+\s+)*)?([\w:.-]+)", todo.pop()):
            body = scripts.get("test" if name == "t" else name)
            if isinstance(body, str) and body not in out:
                out.append(body)
                todo.append(body)
    return out


def heavy(cmd, cwd):
    """Why a command is too heavy for this machine (verify = "ci", $CI unset), or None. Patterns: [heavy] of
    .longhaul/verify.toml; quoted text (commit messages, grep) does not count."""
    if os.environ.get("CI") or verify_mode() != "ci":
        return None
    bare = re.sub(r"'[^']*'|\"[^\"]*\"", "''", cmd)
    if re.search(r"\bverify\b[^;&|\n]*\s--local\b", bare):
        return "`scripts/verify --local` — полный прогон для человека; тебе — `scripts/verify` (набор --fast)"
    conf = project_conf()[0].get("heavy") or {}
    text = "\n".join([bare, *npm_bodies(bare, cwd)])
    hit = next((p for p in conf.get("deny") or [] if re.search(p, text)), None)
    if not hit:
        return None
    serial = conf.get("serial") or ""
    if serial and re.search(serial, "\n".join([cmd, *npm_bodies(bare, cwd)])):
        if re.search(r"--workers[= ]1\b|(^|\s)-j ?1\b", cmd):
            return None
        return f"живые e2e (`{serial}`) — только по одному: добавь `--workers=1`"
    return f"`{hit}` (тяжёлое по [heavy] в .longhaul/verify.toml)"


if data.get("tool_name") == "Bash":
    cmd = inp.get("command") or ""
    why = heavy(cmd, data.get("cwd") or ROOT)
    if why:
        hint = (project_conf()[0].get("heavy") or {}).get("hint") or ""
        deny(f"{why}. Тяжёлое (браузеры, полный verify) — в CI, не на этой машине: push ветки и "
             f"`scripts/hydrate ci <sha>`{f', или `{hint}`' if hint else ''}. Человек в своём терминале может сам.")
    if role in ("worker", "reviewer") and inp.get("run_in_background"):
        deny("воркеру и ревьюеру фоновые команды запрещены: запусти в этом вызове и дождись (timeout до 10 мин).")
    if re.search(r"\bdocker\s+(system|volume|image|container|network|builder)\s+prune\b", cmd) or (
            re.search(r"\bdocker\s+(rm|rmi|kill|stop|volume\s+rm|network\s+rm)\b", cmd)
            and ROOT.name.lower() not in cmd.lower()):
        deny(f"Docker общий с другими проектами: удалять и останавливать можно только ресурсы `{ROOT.name}` "
             "(`docker compose ...` из папки проекта или имя с префиксом проекта).")
    sys.exit(0)

target = inp.get("file_path") or inp.get("notebook_path")
if not target:
    sys.exit(0)
p = Path(target)
p = p if p.is_absolute() else Path(data.get("cwd") or ROOT) / p
repo = next((d for d in [p.parent, *p.parent.parents] if (d / ".git").exists()), ROOT)
try:
    rel = p.resolve().relative_to(repo.resolve()).as_posix()
except ValueError:
    sys.exit(0)
if role == "worker" and data.get("cwd"):
    cwd = Path(data["cwd"]).resolve()
    own = next((d for d in [cwd, *cwd.parents] if (d / ".git").exists()), None)
    if own and own.resolve() != repo.resolve():
        deny(f"{p} — вне твоей рабочей папки {own}. Воркер читает и пишет только в своей worktree.")
if under(rel, HUMAN_ONLY):
    print(f"Longhaul: {rel} меняет только человек. Зафиксируй дыру в docs/spec/ASSUMPTIONS.md.", file=sys.stderr)
    sys.exit(2)
if role in ("worker", "reviewer") and worker_may_not_write(rel):
    print(f"Longhaul: {rel} — защищённый путь, воркеру только чтение. Нужна правка — задача decision для лида.",
          file=sys.stderr)
    sys.exit(2)
sys.exit(0)
