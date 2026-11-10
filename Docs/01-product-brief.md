# Product Brief — Inventario y POS para expos

> Nombre del proyecto: **por definir**
> Estado: **Borrador v0.2** — respuestas preliminares de David; pendiente validar con el dueño de la tienda y con una muestra de su Excel.
> Última actualización: 2026-11-09 · Detalle de servicios y reglas en [02-domain-model.md](02-domain-model.md)

---

## 1. Problema

Una tienda pequeña de juguetes de colección (~1,000 artículos, con varias unidades por artículo) lleva su inventario en un **Excel** y registra las ventas de las **expos en una libreta**. Por eso:

- No sabe con certeza **qué vendió** en cada expo ni en cada día.
- No sabe **cuánto ganó** por día (y el regateo hace que el precio de venta casi nunca sea el de lista).
- No sabe **qué le queda en existencia** dentro de la expo mientras vende.
- El Excel se queda desactualizado: las ventas de la libreta se pasan tarde o nunca.

## 2. Visión

Un sistema donde **el inventario siempre refleja la realidad**: se importa una vez desde el Excel actual, a partir de ahí es la única fuente de verdad, y cada venta del punto de venta (POS) móvil lo actualiza al momento.

## 3. Usuarios y roles

| Rol | Quién | Qué puede hacer |
|---|---|---|
| **Dueño** | El dueño de la tienda | Todo: catálogo, precios, costos, inventario, expos, usuarios, reportes con ganancia |
| **Vendedor** | Ayudantes en el stand | Buscar artículos, registrar ventas, ver existencias de la expo. **No** ve costos ni ganancias |

En una expo pueden vender **varias personas al mismo tiempo desde distintos celulares**.

## 4. Alcance del MVP

### 4.1 Productos
- Alta, edición y baja de artículos.
- Atributos: SKU, marca, línea, nombre (personaje o artículo), precio de lista, costo, **código de barras (opcional)** e **imagen (opcional)**.
- Búsqueda por texto (marca, línea, nombre), por SKU y **escaneando el código de barras con la cámara del celular**.
- Variantes por condición (p. ej. "caja dañada") se manejan como **SKUs distintos**.

### 4.2 Inventario
- Inventario **por SKU** con cantidad **por ubicación** (bodega, tienda, expo).
- **Traspasos**: mandar mercancía a una expo y regresar lo que sobró.
- Ajustes manuales con motivo (merma, conteo físico, etc.).
- La existencia se calcula a partir de **movimientos** (entradas, ventas, traspasos, ajustes) que nunca se borran.

### 4.3 Migración desde Excel
- **Importación inicial** con validación y reporte: filas válidas, posibles duplicados, campos faltantes.
- **Exportar a Excel → editar → reimportar** para cambios masivos (precios, mercancía nueva), con vista previa de cambios y confirmación.
- El Excel **no** es una fuente de verdad paralela: después de la importación inicial, la verdad vive en el sistema.

### 4.4 Lugares de venta
- Configurar lugares de venta: tianguis, Mercado Libre, Facebook, expos.
- Una expo es un lugar de venta **con fechas** y con su propia ubicación temporal de inventario.
- Cada lugar de venta indica de qué ubicación se descuenta lo vendido.

### 4.5 POS móvil
- Venta rápida: buscar o escanear, agregar al carrito, cobrar.
- **Precio ajustable** por línea: se guardan precio de lista y precio real (regateo / precio especial).
- Método de pago: efectivo, transferencia o terminal (con referencia opcional). **Sin integración con la terminal**.
- Cada venta registra **quién vendió**, en qué expo y cuándo.

### 4.6 Reportes
1. **Ventas por expo y por día.** Artículo, cantidad, precio de lista, precio real, descuento, método de pago y vendedor.
2. **Resumen del día.** Total vendido, desglose por método de pago (para cuadrar la caja y la terminal) y ganancia (solo para el dueño).
3. **Existencias en la expo.** Cuánto llevó, cuánto vendió y cuánto le queda de cada artículo.

### 4.7 Preparado para multi-tenant
- Todo el modelo contempla varias organizaciones (tiendas), aunque el MVP opera solo una.
- No incluye registro de nuevas tiendas, planes ni facturación.

### 4.8 Seguridad
- Autenticación de usuarios y autorización por rol.
- Cada servicio valida el token: se pueden probar de forma independiente (Postman / Swagger), pero nunca sin seguridad.

## 5. Fuera del MVP (roadmap)

| Fase | Funcionalidad |
|---|---|
| 1.5 | **Sincronización offline completa** del POS (el modelo de datos queda preparado desde el MVP) |
| 2 | Reportes avanzados: más vendidos, comparación entre expos, rotación de inventario |
| 2 | Front web de administración completo |
| 3 | Integración con la terminal de cobro |
| 3 | Tienda en línea, envíos |
| Futuro | Multi-tienda (producto vendible a otros clientes) |

## 6. Decisiones de diseño tomadas

- **Inventario por SKU**, no por pieza individual: hay varias unidades iguales por artículo.
- **Una sola fuente de verdad** (el sistema). El Excel solo sirve para importar y exportar.
- **Ventas append-only** (solo se agregan, nunca se editan; una corrección es un movimiento nuevo). Esto prepara la sincronización offline y deja auditoría.
- **IDs generados en el cliente** (UUID) para que el celular pueda crear ventas sin servidor.
- **Una venta nunca se bloquea por falta de existencia.** Si la existencia queda negativa, se genera una alerta para revisión. En una expo no se le niega la venta a un cliente.
- **Código de barras ≠ SKU.** Un código de barras puede corresponder a varios SKUs (p. ej. la misma figura "nueva" y "caja dañada"). Si al escanear hay más de uno, el POS pregunta cuál.
- **Imágenes en almacenamiento de objetos**, no en la base de datos; la base guarda solo la referencia.

## 7. Pendientes por validar con el dueño

- [ ] El precio del Excel, ¿es **precio de venta, costo o ambos**? Sin costo no se puede calcular ganancia.
- [ ] Estructura real del Excel: columnas, formato, una fila por artículo o por unidad.
- [ ] Atributos que usa para describir una pieza (¿condición, año, edición limitada?).
- [ ] ¿Sus artículos traen código de barras? ¿Cuántos, aproximadamente?
- [ ] ¿Los ayudantes usarían su propio celular?
- [ ] ¿Qué terminal de cobro usa?
- [ ] ¿Maneja "apartados" o ventas a crédito con conocidos?


## 8. Estrategia de entornos

| Entorno | Para qué | Dónde |
|---|---|---|
| **Local** | Desarrollo | `docker compose` en la máquina del desarrollador |
| **Permanente (demo / uso real)** | Liga pública siempre arriba; que el dueño de la tienda lo use de verdad y evaluar si vale la pena como producto | Un solo servidor virtual de bajo costo (p. ej. DigitalOcean) con el mismo `docker compose` |
| **AWS completo** | Demostrar arquitectura en la nube, IaC, red y seguridad | Levantado y destruido con IaC; cubierto por créditos |

**Regla:** los mismos contenedores corren en los tres entornos. Configuración por variables de entorno, almacenamiento de imágenes vía API compatible con S3 y mensajería detrás de una interfaz propia.


## 9. Criterio de éxito del MVP

En una expo real, el dueño **no usa la libreta**: todas las ventas quedan en el sistema y al final del día puede ver qué vendió, cuánto ingresó (y ganó) y qué le queda, sin pasar nada a mano.

