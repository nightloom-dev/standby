# ADR-0006: сервер находит spend по записи Order(order_ref), а не по событиям spent

- Статус: proposed
- Дата: 2026-12-20
- Машина/автор: unwinned
- Задача: standby-h3a (хвост ревью standby-2tc.13)

## Контекст

После ADR-0004 контракт `line` хранит persistent-запись `Order(String)`: `spend_id` первого spend с этим
`order_ref`, а повторный spend с тем же `order_ref` трапает. Код сервера (standby-2tc.2,
`server/src/chain/index.ts` `spendByOrderRef`) читает эту запись через `getLedgerEntries`. Доки описывают
старый путь: `line.md` §7 говорит, что сервер ищет spend по событиям `spent`, `server-api.md` §7 (шаги 5.2 и 6.1)
и решение 12 — «наименьший `spend_id`, чей `spent` несёт этот `order_ref`». События `spent` живут в RPC
около 7 дней, запись `Order` — пока жив контракт.

## Варианты

1. Записать в доки то, что делает код: запись `Order(order_ref)`.
2. Вернуть код к поиску по событиям: хуже (окно RPC ~7 дней), и дублирует то, что контракт уже хранит.

## Решение

Вариант 1. В `line.md` §7 — фраза про поиск spend; в `server-api.md` §7 шаг 5.2 — «ровно одно событие `spent`»
(так проверяет код) и проверка через `Order(order_ref)`; шаг 6.1 — `spend_id` из `Order(order_ref)`, ссылка на
§8 вместо §7; решение 12 — сервер читает запись `Order(order_ref)`. Кода это не меняет.

## Последствия

- Инварианты: нет.
- Зависимости: нет.
- Затронутые модули и контракты: `contracts/line.md` §7, `contracts/server-api.md` §7 и решение 12. Нужен approve naezo
  (line.md общий).
