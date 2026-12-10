# PATAH · App de retiros y asistencia

App para los coordinadores de PATAH: organiza a las personas por ciudad y parroquia, y por retiros y reuniones. Reemplaza los Google Forms y los Excel del retiro.

Diseño completo: documento "Diseño app PATAH: retiros y asistencia".

## Qué hay hoy

- **Ciudades y parroquias.** Sincelejo, Cúcuta, Guatemala (una parroquia cada una) y Bogotá (Torcoroma, San Juan, Dei Verbum). Cada ciudad tiene su moneda, valor del retiro, edades, cupos y catálogo de prendas.
- **Personas.** Una sola ficha por persona con datos, salud, contactos de emergencia e historial de retiros. Se reconoce por el número de documento.
- **Retiros.** Numerados por ciudad. Lista de caminantes y servidores con estado (inscrito, confirmado, retirado) y marca de retiro sorpresa.
- **Regla:** nadie puede ser caminante más de una vez, aunque sea en otra ciudad (la base de datos lo impide).
- **Importador.** Sube el Excel de respuestas del formulario de caminantes o de servidores, revisa la vista previa (personas nuevas, ya registradas, errores y avisos) y confirma.
- **Coordinadores.** Administrador general, coordinador de ciudad y coordinador de parroquia. Cada uno solo ve sus parroquias. Las personas no tienen usuario.

- **Reuniones y asistencia.** El coordinador crea la reunión y proyecta un QR que cambia cada 30 segundos. Cada miembro lo escanea y escribe su documento la primera vez; después el celular lo recuerda y basta un toque. Quien no aparece deja sus datos y el coordinador lo aprueba. La lista de respaldo permite marcar a mano.
- **Entrada y salida.** Al inicio el QR marca la entrada; al terminar, el coordinador pasa a la salida y todos vuelven a escanear. Solo cuenta la asistencia completa. Las reuniones de antes de este cambio siguen contando con una sola marca.
- **Ciclo de asistencia.** Va de retiro a retiro y es solo un indicador para escoger servidores.
- **Solo cuentan los que pagaron todo.** Llenar el formulario o abonar deja a la persona como inscrita (se le sigue cobrando); cuenta (cupo y regla de un solo retiro) cuando pagó el valor completo y queda en "Pagó todo · cuenta". Al reimportar el formulario se recalcula.

- **Inscripción en línea.** Cada retiro tiene dos enlaces (caminantes y servidores) que reemplazan los Google Forms. El coordinador los abre o cierra desde el retiro. Si la persona ya existe, el enlace solo llena lo que estaba vacío; lo demás queda para que el coordinador lo revise en la ficha.
- **Pagos y cobros.** Se registra cada abono (retiro o prendas). El caminante pasa solo a "Pagó todo" cuando sus pagos cubren el valor. La pestaña de cobros muestra quién debe, cuánto, y a quién escribirle por WhatsApp (en retiro sorpresa, al acudiente).
- **Mesas.** La app propone las mesas: caminantes por edad (la mesa 1 los mayores; la edad manda), nunca un solo hombre o una sola mujer en una mesa, hermanos separados, y los servidores marcados como soportes repartidos. Luego se mueve a cualquiera con un selector y se imprime.
- **Habitaciones.** Se cargan los cuartos de la casa ("202-221", ala, camas, para quién) o se copian de otro retiro. La propuesta nunca mezcla hombres con mujeres ni caminantes con servidores, pone juntos a caminantes de edad parecida y evita, si se puede, que compartan cuarto quienes comparten mesa. Mover a alguien a mano muestra una alerta en vez de bloquear.
- **Prendas.** Hay un enlace aparte para pedirlas (la persona se identifica con documento y fecha de nacimiento); el coordinador ve los totales por prenda, color y talla para mandarlas a hacer.

Para probar el QR con celulares en tu casa, abre la app con la IP del computador (por ejemplo `http://192.168.1.20:3000`), no con `localhost`, y que el celular esté en el mismo WiFi.

- **Funciones.** Cada retiro arranca con las funciones de siempre (las del XVI: comedor, música, campanero, despertar…), por día o para todo el retiro; solo se asignan líder y apoyos. Se importa el Excel de FUNCIONES (matriz; la columna Mesa marca soportes) o el de EQUIPOS, y se suman a las que ya están. Una tabla muestra la carga de cada servidor: quién no tiene tareas y quién está muy cargado.
- **Cargar Excel del retiro.** Se escogen todos los Excel de la carpeta de un retiro y la app reconoce cada uno: formularios, FUNCIONES, EQUIPOS, minuto a minuto, mesas y habitaciones. Sirve también para cargar retiros anteriores (creados como "Ya se realizó"): quienes aparecen en las mesas cuentan como caminantes que asistieron.
- **Historial y asignación automática.** La app lleva el registro de cada servidor: retiros servidos, veces de soporte de mesa (y de soporte 1) y funciones que ha hecho o liderado. Lo de retiros en la app se cuenta solo; lo de antes se importa (Excel de FUNCIONES o EQUIPOS de cada retiro anterior) o se escribe a mano. Con eso propone el soporte 1 de cada mesa y completa las funciones: líderes con más servicios y experiencia en esa función, y apoyos con carga pareja.
- **Minuto a minuto.** Programa por día con hora, actividad, descripción, material, lugar y responsables (servidores enlazados y texto libre), y una nota por día (ej. camiseta). Se importa el Excel de siempre (una hoja por día), se copia de otro retiro y se imprime.

Próximas etapas: inventarios, buses, palancas, autorizaciones y escarapelas.

## Probarlo en tu computador

Requiere Node.js 22.13 o superior (trae SQLite incluido, no hay que instalar base de datos).

```bash
npm install
npm start
```

Abre `http://localhost:3000`. La primera vez te pide crear la cuenta del administrador general.

Pruebas automáticas: `npm test`.

## Datos

- La base vive en `data/patah.db` (SQLite). La carpeta `data/` no se sube al repositorio: tiene datos personales de menores.
- `node scripts/respaldo.js` guarda una copia en `data/respaldos/` (el instalador lo programa todos los días a las 3:30 a. m. y guarda 30 días).

## Instalar en el servidor (Lightsail)

```bash
git clone https://github.com/Camiloechandia/patah.git
cd patah
sudo bash deploy/install.sh patah.vazlia.com
```

Para tener una copia de prueba al lado de la app principal (otra carpeta, otro puerto, otro subdominio apuntando a la misma IP):

```bash
git clone -b <rama> https://github.com/Camiloechandia/patah.git patah-prueba
cd patah-prueba
sudo bash deploy/install.sh prueba.patah.vazlia.com 3001 patah-prueba
```

Para actualizar después: `git pull && npm install --omit=dev && sudo systemctl restart patah`.
