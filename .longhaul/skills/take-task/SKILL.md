---
name: take-task
description: Взять ready-задачу своей машины через атомарный --claim, отдать воркеру в отдельной worktree, прогнать ревью и посадить в main через scripts/land. Основной рабочий цикл лида.
---

# take-task

## 0. Ёмкость

Первая строка `scripts/hydrate status` — «Слоты: занято X из N, ready M». Свободные слоты при ready > 0 —
заполни раньше всего остального: воркеры + ревьюеры одновременно ≤ `max_workers`.
Рутину цикла (claim → воркер → CI → ревьюер → land) может вести диспетчер: `scripts/dispatch` фоном
(Bash `run_in_background`); тебя разбудит только то, что требует решения. Этот скилл — ручной путь.

## 1. Взять

```bash
scripts/bd update <id> --claim     # падает, если задачу уже взяли — бери следующую
```
Задачи `decision` своей машины — не воркеру, а тебе: скилл `write-adr`. Несколько мелких задач
одного модуля (≤50 строк каждая) — одному воркеру пачкой, коммит на каждую.

## 2. Воркер

Claude Code: сабагент `worker` (своя worktree от `origin/main`), `model` = `models.worker`, в фоне.
Промпт — только id, карточку не пересказывай (воркер получит её из пакета):
> «Задача <id>. Первым делом `scripts/hydrate worker <id>`, ветка `<модуль>/<id>`.»

`scripts/bd update <id> --set-metadata branch=<модуль>/<id>` — по ней `land` найдёт ветку.

Внешний CLI (по желанию, другая модель):
```bash
git fetch -q origin && git worktree add .longhaul/tmp/wt-<id> -b <модуль>/<id> origin/main
codex exec -C .longhaul/tmp/wt-<id> -s workspace-write -c sandbox_workspace_write.network_access=true \
  "$(cd .longhaul/tmp/wt-<id> && scripts/hydrate worker <id>)" < /dev/null
git -C .longhaul/tmp/wt-<id> add -A && git -C .longhaul/tmp/wt-<id> commit -m "<id>: ..."   # коммит за Codex
```

## 3. Отчёт воркера (≤5 строк; детали — в `scripts/bd comments <id>`)

- Создал `decision` → задача ждёт ADR (`write-adr`), потом новый воркер с той же веткой.
- `verify` (или CI на его SHA — `scripts/hydrate ci <sha>`) красный → новый воркер на ту же ветку.
- Зелёный → скилл `review`.
- Ждёт approve или работы соседа → задача соседу с `--deps blocks:<id>`, не тред с просьбой.

## 4. Посадить

```bash
scripts/land <id>           # approve на HEAD (или тот же патч после rebase) + verify (CI на SHA или
                            # локальный след) → PR, CI, squash, bd close, уборка
scripts/land <id> --queue   # то же фоном; итог придёт событием wake
```
`land` отказывает с причиной (ревью не на этот коммит, verify не было, CI красный или не стартует,
конфликт, контракт без `peer_approve`) — исправь причину, не обходи. Конфликт с main — rebase делает
воркер (approve сохранится: тот же патч). Посадки идут по одной (блокировка).

## 5. После

- Итог задачи — в `--reason` закрытия (land пишет его из заголовка; важное узнанное — `scripts/bd
  comment <id>` до land).
- STATE (`scripts/hydrate state --set`) — только когда меняется «где мы»: веха, следующий шаг, блокеры.
- Разблокировал задачу соседа — ничего не делай: его разбудит wake-channel.
- Раз в несколько задач — `scripts/hydrate gc` (смерженные worktree и ветки).
