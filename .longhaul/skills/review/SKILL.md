---
name: review
description: Ревью задачи сабагентом-ревьюером в свежем контексте — approve или reject по чек-листу (ТЗ, ADR, инварианты, дубли, честность тестов) на конкретный коммит; вердикт ревьюер пишет сам (hydrate verdict).
---

# review

1. Ветка зелёная: при `verify = ci` — CI на её SHA (`scripts/hydrate ci <sha>`; ревьюер проверит сам),
   при `local` — `scripts/verify`. Статус `review` ставит `hydrate review` сам.
2. Модель — по риску: `scripts/hydrate review-model <id>` (малый дифф без контрактов, ADR и защищённых
   путей → `models.reviewer_small`, иначе `models.reviewer`; пишется в задачу для `longhaul stats`).
3. Claude Code: сабагент `reviewer` с этой моделью, **каждый раунд — новый** (не SendMessage старому):
   > «Ревью задачи <id>. Рабочая папка <путь worktree задачи> — сначала `cd` туда,
   > потом `scripts/hydrate review <id>`.»
   Другая модель: `(cd <worktree> && codex exec "$(scripts/hydrate review <id>)")`.
   Ревьюер занимает слот так же, как воркер.
4. Вердикт ревьюер пишет сам (`scripts/hydrate verdict`): статус, `review`, `review_sha`,
   `review_rejects`, замечания комментарием, хвосты — задачами `review-tail` с `discovered-from`.
   Тебе он отвечает 1–3 строками; в bd за него не пиши.
5. `reject` 1 → новый воркер на ту же ветку: «исправь по `scripts/bd comments <id>`»; повторное ревью
   смотрит только новое. `reject` 2 → задача к тебе.
6. `batch`-режим: ревьюер получает список `<id>:<worktree>` и пишет вердикт на каждую.
