# ADR-0003: Node.js + TypeScript + NestJS para los servicios backend

- **Estado:** Aceptado
- **Fecha:** 2026-11-11

## Contexto
Se construirán cuatro microservicios. Deben ser ligeros (entorno permanente en un servidor pequeño), documentar su API con Swagger, tener una estructura consistente entre servicios y usar tecnología con amplia adopción en el mercado.

## Opciones consideradas
1. **Node.js + TypeScript + NestJS** — bajo consumo de memoria, tipado estático, estructura por módulos con inyección de dependencias (similar a Spring), validación y Swagger generados desde el código. Muy usado en la industria.
2. **Node.js + TypeScript + Fastify / Express** — más ligero, pero la estructura la define cada equipo; en cuatro servicios eso tiende a divergir.
3. **Java + Spring Boot** — muy robusto y común en banca, pero mayor consumo de memoria y arranque más lento.
4. **Go** — muy eficiente, pero menor familiaridad y ecosistema web menos estructurado.

## Decisión
Node.js (versión LTS) con **TypeScript** y **NestJS** en los cuatro servicios, cada uno empaquetado en su propio contenedor Docker.

## Consecuencias
- Misma estructura, convenciones y herramientas en todos los servicios.
- Swagger/OpenAPI generado automáticamente: cada servicio se puede probar desde Swagger o Postman.
- TypeScript permite compartir los tipos de los eventos entre servicios.
- Pendientes en ADRs propios: ORM y migraciones, mensajería, estructura del repositorio.
