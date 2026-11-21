# ADR-0001: PostgreSQL como base de datos de todos los servicios

- **Estado:** Aceptado
- **Fecha:** 2026-11-11

## Contexto
El sistema maneja inventario y dinero: necesita transacciones confiables, integridad y consultas de reportes. Debe estar preparado para multi-tenant y correr con costo mínimo en tres entornos (local, servidor barato, AWS).

## Opciones consideradas
1. **PostgreSQL** — transacciones ACID, `uuid` y `jsonb` nativos, Row-Level Security para multi-tenant, disponible en cualquier proveedor y en Docker. Gratuito.
2. **MySQL** — también relacional y portable, pero sin Row-Level Security nativo y con un `jsonb` menos capaz.
3. **DynamoDB / MongoDB** — escalan bien, pero el dominio es relacional (ventas, líneas, pagos) y necesita transacciones; DynamoDB además amarra a AWS.

## Decisión
PostgreSQL. **Una instancia por entorno, con una base de datos por servicio** (`identidad`, `productos`, `ventas`, `reportes`) y un usuario de base de datos por servicio con permisos solo sobre la suya.

## Consecuencias
- La frontera entre servicios la impone la base: PostgreSQL no permite JOIN entre bases distintas.
- Multi-tenant con `tenant_id` en todas las tablas y Row-Level Security como red de seguridad.
- Una sola instancia mantiene el costo bajo; si un servicio crece, su base se muda a otra instancia sin afectar a los demás.
- Una instancia compartida es un punto único de falla: aceptable para este tamaño.
