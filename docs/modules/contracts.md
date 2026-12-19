# Модуль contracts

- Владелец: naezo (см. OWNERS)
- Пути: contracts/
- Контракты: docs/architecture/contracts/quake-registry.md, line.md
- Связанные ADR: ADR-0002

## Назначение

Soroban-контракты Standby: Cargo workspace в корне, четыре крейта.

## Публичный API

- `contracts/quake-registry` (cdylib, `src/lib.rs`) — реестр землетрясений; пока пустой конструктор.
- `contracts/line` (cdylib, `src/lib.rs`) — линия выплат; пока пустой конструктор.
- `contracts/share-split` (no_std lib, `src/lib.rs`) — раздел долей; пока пусто.
- `contracts/zone-check` (no_std lib, `src/lib.rs`) — проверка зоны; пока пусто.

## Зависит от

`soroban-sdk` 30.0.0 (workspace); только из deps.allow.

## Заметки для воркера

`stellar contract build` (wasm32v1-none) даёт quake_registry.wasm и line.wasm. Release-профиль — в корневом Cargo.toml.
