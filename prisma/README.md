# Base de datos

Desde la raíz del proyecto, con las dependencias instaladas y un `.env` que contenga
`DATABASE_URL="file:../db/custom.db"`:

```bash
npm run db:push
npm run seed
npm run dev
```

`schema.prisma` define las tablas y genera el cliente Prisma. `seed.ts` crea el
administrador definido en `src/lib/constants.ts`, las dos áreas institucionales
y los catálogos faltantes. Conserva registros, contraseñas y estados existentes.
El inicio de sesión también invoca esta inicialización. Las tablas deben existir antes.

## Áreas sin clasificación

`Area` se identifica por su nombre único. Ya no existe el catálogo `TipoArea` ni
el campo `tipoAreaId`. Se mantienen el identificador, responsable, estado activo
y las relaciones de cada área con usuarios, ubicaciones y reportes. El endpoint
`GET /api/areas` devuelve `id`, `nombre` y `responsable`; se retira `/api/tipos-area`.

Para actualizar una base existente, detén el servidor y ejecuta con Node.js 22.13
o posterior:

```bash
npm run db:remove-area-classification
npm run db:generate
```

La migración usa `DATABASE_URL` (la variable de entorno tiene prioridad sobre
`.env`), guarda una copia SQLite consistente en `db/backups/` si la base está
en `db/`, y elimina la clasificación en una transacción. Conserva los IDs y
comprueba las claves foráneas antes de confirmar; ante un error revierte los
cambios. Puede ejecutarse de nuevo sin modificar una base ya migrada. No usa
`db:reset` ni requiere aceptar otras pérdidas de datos de `db:push`.

Después reinicia el servidor; en producción, recompila con `npm run build`.
Las instalaciones nuevas siguen usando `db:push` y `seed` como se indica arriba.
El diagrama actualizado está en
[base-datos.html](../.archify/architecture-base-datos-20261006-113714/base-datos.html).
Representa los modelos y relaciones de `prisma/schema.prisma`; sus fuentes se
conservan como una instantánea local junto al gráfico.

## Actualización del contador de reportes

Después de actualizar el código, ejecuta `npm run db:push` y `npm run db:generate`
antes de iniciar el servidor. Esto agrega `ContadorReporte` sin borrar reportes.

Los códigos `RPT-AAAA-NNNN` usan un contador persistente por año. En la primera
creación de cada año, el contador parte del mayor sufijo numérico de los códigos
existentes de ese año; ignora códigos de demostración y sufijos no numéricos.
Sin reportes previos, empieza en `0001`. No se modifican los códigos existentes.
Los números de reportes eliminados antes de esta actualización no se pueden
deducir de la base actual.

La reserva del número, el reporte, sus equipos y el historial inicial se guardan
en una transacción. Borrar reportes no reduce el contador, y un fallo al guardar
revierte también la reserva. El número puede superar los cuatro dígitos.

`npm test` incluye pruebas del SQL real con SQLite temporal y conexiones en
workers independientes, además de pruebas de la transacción del endpoint con
un adaptador de prueba. No modifica `db/custom.db`.

## Varios técnicos por reporte

Al actualizar una instalación, ejecuta `npm run db:push` y reinicia el servidor
(en producción, ejecuta también `npm run build`). Se agrega la tabla de relaciones
`_ReporteTecnicos` sin borrar datos. Las asignaciones singulares anteriores siguen
siendo válidas, sin necesitar un traslado de datos.

El formulario de creación/edición y el cambio de estado permiten seleccionar
varios técnicos con el permiso `reportes.asignar`. La API recibe
`tecnicosAsignadosIds: ["id1", "id2"]`; una lista vacía desasigna a todos y omitir
el campo conserva la asignación al editar. No se admiten nuevos técnicos inactivos,
identificadores inexistentes ni usuarios de otro rol, salvo el propio auditor que realiza la asignación. Se pueden conservar técnicos
ya asignados que hayan sido desactivados. El campo singular `tecnicoAsignadoId`
sigue disponible para clientes anteriores y reemplaza la asignación completa.

Todos los asignados tienen acceso según sus permisos y reciben las notificaciones
de creación/cambio de estado; al editar se notifica a los nuevos asignados. Las
exportaciones muestran todos los nombres. Un reporte compartido cuenta una vez
para cada técnico en estadísticas y ranking, y una sola vez en los totales generales.

`scripts/tests/tecnicos-reportes.test.mjs` prueba estos flujos con Prisma y una base
SQLite temporal. Requiere las dependencias instaladas y el cliente generado;
`npm test` la ejecuta junto con las pruebas existentes.

## Ejemplos opcionales

```bash
npm run seed:demo
```

Agrega seis cuentas (`demo.admin`, `demo.tec1` a `demo.tec4`, `demo.auditor`) y 21
reportes con códigos `DEMO-0001` a `DEMO-0021`. Las cuentas nuevas usan `DEMO_PASSWORD`
si está definida, o `Temporal2026!`. Repetir el comando no cambia sus contraseñas ni
duplica los reportes. Los identificadores `seed-demo.*` y códigos `DEMO-*` se reservan
para estos ejemplos. No se ejecuta en producción.

## Reinicio manual de pruebas

`dev` y `dev:lan` conservan los datos. `db:fresh` (también `db:reset`) borra y recrea
las tablas y carga únicamente los datos básicos. Exige `NODE_ENV=development`,
`--confirm-reset` y una base local `db/development.db` o `db/test.db`, sin enlaces.
Nunca admite `db/custom.db`. Detén el servidor antes del reinicio.

Ejemplo en Bash, sobre una base de desarrollo separada:

```bash
NODE_ENV=development DATABASE_URL="file:../db/development.db" npm run db:fresh -- --confirm-reset
```

Para usar esa misma base en la aplicación, configura esa `DATABASE_URL` en `.env`.
El reinicio lee `.env`; las variables de la terminal tienen prioridad. Usa Node.js
22 o posterior. No elimina archivos adjuntos de `public/uploads`.

Con Bun puedes usar `bun run` en lugar de `npm run`; para la confirmación:
`bun run db:fresh --confirm-reset`.

## Pruebas de los scripts

`npm run test:db` requiere Node.js 22.13 o posterior. Comprueba conservación de
datos, repetición de seeds, propagación de errores y restricciones del reinicio.
Usa dobles de Prisma y archivos temporales; no modifica la base de la aplicación.

Las instalaciones anteriores convierten el rol `superadmin` a `admin` al ejecutar
el bootstrap (inicio de sesión o `seed`). Se conservan el nombre de usuario, la
contraseña, el estado de la cuenta y las relaciones. Las instalaciones nuevas
crean la cuenta inicial `admin`. Los administradores tienen todos los permisos;
los permisos personalizados se aplican a técnicos y auditores.

## Estadísticas operativas y trazabilidad de resoluciones

Después de actualizar el código, realiza una copia de seguridad de SQLite y ejecuta
`npm run db:push` y `npm run db:generate`. Reinicia el servidor; en producción,
recompila con `npm run build`. No uses `db:reset` para esta actualización.
Se añaden campos opcionales al historial, la relación de colaboradores y el vínculo
entre reportes recurrentes. Los registros anteriores se conservan sin atribuirles
responsables que no fueron registrados.

Al pasar un reporte abierto (`pendiente` o `en_proceso`) a `resuelto` o `cerrado`,
la API exige `responsableResolucionId` y acepta `colaboradoresResolucionIds`.
Ambos seleccionan técnicos activos, independientemente de los asignados. El actor
que cambia el estado se sigue guardando en `usuarioId`. La solución de ese ciclo
se conserva en `solucionRegistrada`. Estado y evento se escriben atómicamente;
una actualización concurrente de una versión antigua devuelve 409. Pasar de
`resuelto` a `cerrado` conserva la fecha de solución y no suma otra resolución.
Reabrir borra la fecha actual de resolución, conservando los ciclos en el historial.

El formulario de creación/edición acepta `reincidenciaDeCodigo`, el código de un
reporte anterior accesible. Vaciarlo elimina el vínculo. La API impide enlaces a
sí mismo o a reportes posteriores. Las recurrencias se cuentan únicamente cuando
hay ese vínculo explícito: compartir equipo o ubicación no basta para confirmarlas.

`GET /api/estadisticas/operativas?desde=AAAA-MM-DD&hasta=AAAA-MM-DD` devuelve:

- Pendientes actuales por antigüedad y prioridad, y los diez más antiguos. Estos
  indicadores siempre incluyen todo el trabajo abierto, sin filtro de creación.
- Reportes resueltos únicos y número de ciclos resueltos dentro del período.
- Responsables declarados y colaboraciones; no se deducen de las asignaciones.
- Reportes reabiertos únicos y cantidad de transiciones de resuelto/cerrado a abierto.
- Promedio y mediana por tipo, en horas naturales desde creación o última reapertura
  hasta la resolución. Cada ciclo resuelto aporta una observación.
- Recurrencias creadas en el período, por equipo (activo o marca + serie), ubicación
  y tipo de problema. Cada reporte se cuenta una vez en el total; puede figurar en
  varios equipos. Los equipos sin identificador no se agrupan como si fueran uno.
- Evolución mensual de creados, resueltos y pendientes al cierre del mes. Los
  resueltos se agrupan por fecha de solución, incluso si fueron creados antes o
  se reabrieron después. En la serie mensual un reporte cuenta una vez por mes;
  puede aparecer en varios meses si volvió a resolverse.

Sin fechas, la actividad abarca los últimos seis meses. El día final es inclusivo;
el histórico se corta en hoy si la fecha final es futura. El máximo es cinco años.
Las fechas usan la zona horaria del proceso servidor: configura `TZ=America/Havana`
en el entorno de arranque para mantener los días y meses de la institución.
Los indicadores antiguos de distribución siguen filtrándose por fecha de creación.

Los datos antiguos con fecha de resolución pero sin evento se contabilizan sin
responsable. Los reportes cuyo estado no se puede reconstruir quedan excluidos
solo de la evolución histórica y se informa su cantidad. Los pendientes actuales
siguen siendo exactos. Las estadísticas respetan la visibilidad de reportes del
usuario. Eliminar definitivamente un reporte también elimina su historial y
puede dejar sin vínculo a sus reincidencias; los resultados reflejan los datos
conservados, no un archivo de reportes borrados.

Excel e informe PDF incluyen estas métricas y las mismas definiciones de período.
`npm test` incluye cálculos con fechas controladas y flujos reales con SQLite
para participación, reaperturas, recurrencia, permisos y exportación.
