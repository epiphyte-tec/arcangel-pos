# Modelo de dominio — v0.2

> Deriva de [01-product-brief.md](01-product-brief.md). Describe **conceptos de negocio, reglas y dueños de los datos**, no tablas.

## 1. Lenguaje del dominio

| Término | Significado |
|---|---|
| **Organización (tenant)** | Una tienda que usa el sistema. En el MVP hay una sola, pero todo el modelo la contempla. |
| **Artículo** | Un tipo de producto vendible, identificado por su **SKU**. Ej. "Spider-Man Marvel Legends, nuevo". |
| **Código de barras** | Dato de búsqueda. Un código puede corresponder a varios artículos (nuevo / caja dañada). |
| **Ubicación** | Dónde está **físicamente** la mercancía: bodega, tienda, la caja que va a una expo. |
| **Lugar de venta** | **Por dónde** se vende: tianguis de los sábados, Mercado Libre, Facebook, una expo. Puede tener fechas (expo) o ser permanente (tianguis, en línea). |
| **Movimiento** | Cualquier cambio de existencias: entrada, traspaso, venta, devolución o ajuste. **Nunca se borra ni se edita.** |
| **Existencia** | Cantidad de un artículo en una ubicación. **Se calcula** sumando movimientos; no se captura. |
| **Venta** | El ticket completo: líneas, pagos, vendedor, lugar de venta y momento. Inmutable. |
| **Línea de venta** | Cada renglón del ticket: artículo, cantidad, precio de lista, precio real. |
| **Pago** | Una forma de cobro aplicada a la venta. Una venta puede tener varios (parte efectivo, parte transferencia). |
| **Precio de lista / precio real** | Lo que dice el producto vs. lo que realmente se cobró (regateo). |

### Ubicación vs. lugar de venta

| Lugar de venta | Descuenta de la ubicación |
|---|---|
| Tianguis (puesto 1 y 2) | Tienda / puesto, según cómo lo opere |
| Mercado Libre, Facebook | Bodega |
| Expo "Diciembre 2026" | Ubicación temporal de la expo |

Cada lugar de venta indica **de qué ubicación se descuenta** lo vendido.

## 2. Servicios y dueños de los datos

```mermaid
flowchart LR
    subgraph IAM["Identidad"]
        ORG[Organización]
        U[Usuario / Rol]
    end
    subgraph PROD["Productos"]
        subgraph PDEF["Módulo: artículos"]
            A[Artículo]
            CB[Código de barras]
            IMG[Imagen]
        end
        subgraph PINV["Módulo: existencias"]
            UB[Ubicación]
            MOV[Movimiento]
            EX[Existencia]
        end
        XLS[Importación / exportación Excel]
    end
    subgraph VEN["Ventas"]
        LV[Lugar de venta]
        V[Venta]
        L[Línea de venta]
        P[Pago]
    end
    subgraph REP["Reportes"]
        RM[(Modelo de lectura)]
    end

    IAM -. "JWT con tenant_id y rol" .-> PROD
    IAM -.-> VEN
    IAM -.-> REP
    VEN -- "consulta artículo, precio y existencia" --> PROD
    VEN == "evento: VentaRegistrada" ==> PROD
    VEN == "eventos de ventas" ==> REP
    PROD == "eventos de productos y movimientos" ==> REP
```

| Servicio | Es dueño de | Responde preguntas como |
|---|---|---|
| **Identidad** | Organizaciones, usuarios, roles, datos de la tienda (nombre, moneda) | ¿Quién eres? ¿De qué tienda? ¿Qué puedes hacer? |
| **Productos** | Artículos, marcas, líneas, códigos de barras, imágenes, ubicaciones, existencias, movimientos, importación/exportación de Excel | ¿Qué es esto? ¿Cuánto cuesta? ¿Cuántos hay y dónde? |
| **Ventas** | Lugares de venta (incluidas expos), ventas, líneas, pagos, métodos de pago | ¿Qué se vendió, dónde, a cuánto y quién lo vendió? |
| **Reportes** | Modelo de lectura construido a partir de eventos | ¿Cómo me fue en esta expo? ¿Cuánto gané este mes? |

- **No hay servicio de configuración.** Cada servicio es dueño de sus propios catálogos (marcas en Productos, métodos de pago en Ventas, datos de la tienda en Identidad).
- **Productos tiene dos módulos internos** con tablas separadas (artículos y existencias), para poder dividirlo en dos servicios en el futuro sin rediseñar.

## 3. Conceptos por servicio

```mermaid
erDiagram
    ORGANIZACION ||--o{ USUARIO : "tiene"

    ARTICULO ||--o{ CODIGO_BARRAS : "se busca por"
    ARTICULO ||--o| IMAGEN : "puede tener"
    UBICACION ||--o{ MOVIMIENTO : "registra"
    ARTICULO ||--o{ MOVIMIENTO : "afecta"

    LUGAR_VENTA ||--o{ VENTA : "se vende en"
    VENTA ||--|{ LINEA_VENTA : "contiene"
    VENTA ||--|{ PAGO : "se cobra con"
```

Las relaciones **entre servicios** no son llaves foráneas: son referencias por ID (`articulo_id`, `ubicacion_id`, `vendedor_id`) a datos que viven en otro servicio.

## 4. Reglas del dominio

1. **Todo registro lleva `tenant_id`.** Cada consulta filtra por él (PostgreSQL Row-Level Security como red de seguridad).
2. **Las ventas son inmutables.** Una corrección es una devolución (un movimiento nuevo), nunca un UPDATE.
3. **Una venta nunca se bloquea por existencia.** Si la existencia queda negativa, se genera una alerta.
4. **La línea de venta guarda una foto (snapshot) del artículo al momento de vender**: nombre, precio de lista, precio real y **costo**. Si mañana cambia el costo, la ganancia de ayer no cambia, y Ventas no depende de Productos para sus reportes.
5. **Los IDs se generan en el cliente (UUID)**, para que el celular pueda crear ventas sin servidor.
6. **Solo el rol Dueño ve costos y ganancias.**
7. **Consultas operativas al dueño del dato, análisis a Reportes.** La existencia en vivo durante una expo se consulta en Productos; "¿cómo me fue en la expo?" se consulta en Reportes, que puede ir unos segundos atrás.

## 5. Comunicación entre servicios

| De → A | Tipo | Por qué |
|---|---|---|
| Ventas → Productos | Síncrona (HTTP) | El POS necesita datos, precio y existencia al momento de agregar al carrito. |
| Ventas → Productos | **Asíncrona (evento `VentaRegistrada`)** | La venta no debe fallar si Productos está caído; el descuento de existencias llega por evento (consistencia eventual). Es el mismo patrón que necesitará la sincronización offline. |
| Ventas, Productos → Reportes | **Asíncrona (eventos)** | Reportes arma su propio modelo de lectura; con bases separadas no hay JOIN entre servicios (CQRS). |
| Todos → Identidad | Validación local del JWT | Cada servicio verifica el token sin llamar a Identidad en cada petición. |

## 6. Importación y exportación de Excel

### Principio
Después de la carga inicial, **el sistema es la fuente de verdad**. El Excel puede seguir existiendo como **vista y herramienta de edición masiva**, pero **nunca sobrescribe existencias directamente**.

### Exportación
El archivo exportado incluye, además de los datos visibles:
- **ID interno** de cada artículo (columna protegida u oculta).
- **Existencia por ubicación al momento de exportar** (la "foto base").
- **Fecha y hora de exportación**.

### Reimportación: comparación de tres vías
Como en un merge de Git, se comparan tres versiones de cada dato:

| Base (al exportar) | Excel (lo que editó) | Sistema (hoy) | Resultado |
|---|---|---|---|
| 10 | 10 | 7 | **No cambia nada.** Hubo ventas en el sistema; el Excel solo traía el dato viejo. Queda 7. |
| 10 | 12 | 10 | **Ajuste +2** (movimiento "ajuste por importación"), previa confirmación. |
| 10 | 12 | 7 | **Conflicto.** Ambos cambiaron; se muestra al usuario para que decida. |

Las mismas reglas aplican a precio, costo y demás datos del artículo.

- **Filas nuevas (sin ID)** → artículos nuevos; su cantidad entra como movimiento de **entrada**.
- **Filas borradas** → **no se borra nada**. Se reportan; dar de baja un artículo es una acción explícita en el sistema.
- **Nada se aplica sin una vista previa** de cambios, conflictos y errores, y una confirmación.

### Dos modos de importación
| Modo | Cuándo | Cómo interpreta la cantidad |
|---|---|---|
| **Edición** (por defecto) | Cambios de precios, altas, correcciones | Diferencia contra la foto base (tabla de arriba) |
| **Conteo físico** | Contó la mercancía a mano y quiere fijar la cantidad real | Cantidad absoluta: el sistema genera el ajuste necesario para llegar a ese número |

### Carga inicial
No hay foto base: todas las filas son artículos nuevos y sus cantidades son **entradas iniciales**.

## 7. Decisiones abiertas

- [ ] **Identidad:** ¿la construimos o usamos un proveedor (Keycloak, Cognito)? Se decide en los ADRs de tecnología.
- [ ] **Precio de lista:** ¿vive en Productos o en un futuro contexto de "Precios" (precios por lugar de venta, promociones)? MVP: Productos.
- [ ] **Tianguis:** ¿la mercancía de los puestos se queda ahí (ubicación propia) o va y viene de la bodega cada sábado? Validar con el dueño.

## 8. Nota honesta sobre la arquitectura

Para un solo cliente con ~1,000 artículos, un **monolito modular** sería la opción pragmática. Elegimos microservicios **deliberadamente**, para demostrar límites de contexto, comunicación asíncrona, CQRS, seguridad entre servicios, multi-tenancy y despliegue independiente. Los límites están pensados para que el sistema también pudiera vivir como un monolito modular sin rediseñar el dominio.



