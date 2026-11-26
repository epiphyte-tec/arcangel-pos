# Arquitectura interna de un servicio

Cómo se organiza el código **dentro** de cada servicio NestJS. Aplica igual a Identidad, Productos, Ventas y Reportes.

## Las capas

```
Petición HTTP
     │
     ▼
┌──────────────┐  Qué entra y qué sale por HTTP: rutas, validación de la                      entrada,
│  Controller  │  códigos de respuesta, roles requeridos. NO tiene reglas                     de negocio
└──────┬───────┘  ni SQL. Si mañana la entrada fuera una cola en vez de                       HTTP, esto cambia.
       ▼
┌──────────────┐  Los casos de uso: "registrar un traspaso", "aplicar una                     importación".
│   Service    │  Aquí viven las reglas de negocio y se abre la transacción.
└──────┬───────┘  No sabe de HTTP ni escribe SQL directamente.
       ▼
┌──────────────┐  Acceso a datos: las consultas SQL con Kysely. Una función                   por consulta
│  Repository  │  ("buscar productos con existencias", "insertar                              movimiento").
└──────┬───────┘  No decide reglas: solo lee y escribe.
       ▼
   PostgreSQL
```

**La regla de dependencia:** cada capa solo conoce a la de abajo. El controller llama al service; el service llama al repository. Nunca al revés, y el controller nunca salta directo al repository.

**¿Y MVC?** Es la misma idea de separar responsabilidades. En una API no hay *View*: la "vista" es el JSON que devuelve el controller. El *Model* de MVC aquí se reparte entre el service (reglas) y el repository (datos).

### Por qué separar así

- **Cada cosa tiene un solo lugar.** ¿Un bug en una regla de negocio? Está en el service. ¿Una consulta lenta? En el repository.
- **Se prueba por partes.** El service se prueba con un repository falso, sin base de datos; el repository se prueba contra una base real.
- **Se puede cambiar una capa sin tocar las otras.** Si una consulta se reescribe por rendimiento, el service ni se entera.

## Organización por funcionalidad, no por capa

Las carpetas se agrupan por **funcionalidad** (módulo), y dentro de cada una van sus capas:

```
src/
├── main.ts                    arranque: versionado, Swagger, puerto
├── app.module.ts              módulo raíz: importa los demás
├── database/                  infraestructura compartida por todo el servicio
│   ├── database.module.ts       conexión Kysely (pool de conexiones)
│   ├── db.types.ts              tipos de las tablas, GENERADOS con kysely-codegen
│   └── tenant-transaction.ts    abre transacción + set_config del tenant
├── health/
│   ├── health.module.ts
│   └── health.controller.ts
└── products/
    ├── products.module.ts       declara controller, service y repository
    ├── products.controller.ts   HTTP
    ├── products.service.ts      casos de uso
    ├── products.repository.ts   SQL
    └── dto/                     forma de lo que entra y sale (Data Transfer Objects)
```

Así, todo lo de productos está junto. La alternativa (una carpeta `controllers/`, otra `services/`, otra `repositories/`) obliga a saltar entre carpetas para entender una sola funcionalidad.

## El módulo: cómo se conectan las piezas

```ts
@Module({
  controllers: [ProductsController],
  providers: [ProductsService, ProductsRepository],
})
export class ProductsModule {}
```

NestJS lee esto y arma el grafo: cuando el controller pide un `ProductsService` en su constructor, Nest lo crea y se lo **inyecta**; lo mismo el service con el repository. Ninguna clase hace `new` de sus dependencias. Es inyección de dependencias, igual que en Spring.

## DTOs

Un DTO (*Data Transfer Object*) define la forma exacta de lo que entra o sale por la API. Sirve para validar la entrada, para documentar Swagger y para **no exponer la tabla tal cual**: por ejemplo, el DTO de respuesta decide que `cost` solo aparece para el rol Dueño.

## Dónde va cada regla del proyecto

| Regla                                                         | Capa                                     |
| ------------------------------------------------------------- | ---------------------------------------- |
| Validar que `quantity` sea un entero positivo                 | DTO (validación de entrada)              |
| Ocultar `cost` si el rol no es `owner`                        | Controller / DTO de respuesta            |
| "Un traspaso genera salida y entrada con el mismo `group_id`" | Service                                  |
| Abrir la transacción y fijar `app.tenant_id`                  | Service, con el helper de `database/`    |
| Escribir el evento en el outbox en la misma transacción       | Service (llama al repository del outbox) |
| `SELECT` de productos con sus existencias                     | Repository                               |
