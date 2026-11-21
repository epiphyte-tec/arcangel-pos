# ADR-0004: SQL como fuente de verdad — migraciones con dbmate y consultas con Kysely

- **Estado:** Aceptado
- **Fecha:** 2026-11-12

## Contexto
El diseño depende de funciones de PostgreSQL que requieren control preciso del SQL: Row-Level Security con `tenant_id` fijado por transacción, UPSERTs que suman en Reportes, outbox escrito en la misma transacción que el cambio y tablas de solo INSERT. Se busca saber exactamente qué consulta se ejecuta y mantener seguridad de tipos en TypeScript.

## Opciones consideradas
1. **ORM completo (Prisma, TypeORM)** — productivo, tipado y con integración oficial en NestJS; pero oculta el SQL, facilita consultas N+1 y estorba en RLS, UPSERTs y outbox, que terminarían en SQL crudo.
2. **SQL crudo con el driver `pg`** — control total, pero sin tipos: un error de columna aparece hasta ejecutar.
3. **Query builder tipado (Kysely) + migraciones en SQL puro (dbmate)** — control total del SQL con verificación de tipos en compilación.
4. **Lógica en funciones de base de datos (PL/pgSQL)** — descartado para reglas de negocio: difícil de probar en CI, se despliega aparte del código y amarra al motor.

## Decisión
- **Migraciones:** archivos `.sql` escritos a mano, aplicados con **dbmate** (independiente del lenguaje).
- **Consultas:** **Kysely**; SQL literal cuando convenga.
- **Tipos:** generados desde la base migrada con **kysely-codegen**.

Flujo: escribir migración → `dbmate up` → `kysely-codegen` → consultas tipadas.

## Consecuencias
- El esquema real (no un modelo intermedio) es la fuente de verdad; se lee y se revisa como SQL.
- Errores de columnas y tipos se detectan al compilar.
- RLS sencillo: cada transacción ejecuta `set_config('app.tenant_id', ...)` antes de sus consultas.
- NestJS no trae integración oficial con Kysely: se implementa un *provider* propio, reutilizado en los cuatro servicios.
- Funciones de base de datos solo para mecánica (p. ej. triggers de `updated_at`), nunca para reglas de negocio.
