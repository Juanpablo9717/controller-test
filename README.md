# Diagnóstico DS4

Herramienta local para diagnosticar el estado de controles DualShock 4 y llevar un registro de cada uno. Funciona sin internet, en Chrome, en una MacBook con Apple Silicon. Es **solo lectura**.

## Cómo usarla

```bash
ds4-test
```

Abre Chrome en `http://localhost:8766`. Luego:

1. Pulsa **Nuevo control** y sigue el paso a paso (unos 4 minutos).
2. La primera vez que conectas un control por USB, te pide un **nombre** (ej. “Verde camuflado”). Se asocia a su MAC, que es única, y las próximas veces lo reconoce solo.
3. Al terminar verás el informe con su estado: **Buen estado / Funciona con detalles / Con fallas / Incompleto**.
4. Pulsa **Probar siguiente control**. Cuando termines con todos, abre **Comparar** para ver los controles lado a lado.
5. **Imprimir / Guardar PDF** guarda el informe. Si quedaron pruebas sin hacer, **Completar pruebas faltantes** repite solo esas.

Durante las pruebas, el propio control hace de mando: **✕ = sí**, **○ = no**, y mantener **Options 1,5 s** salta el paso. En el teclado: Enter = sí, Esc = no, S = saltar.

Si el comando no existe en otra terminal, ejecútalo con la ruta completa: `"<carpeta del proyecto>/bin/ds4-test"`.

Para detener el servidor local:

```bash
pkill -f 'server.py 8766'
```

## Versión en línea

También está publicada en **https://juanpablo9717.github.io/ds4-diagnostico/**. Funciona en Chrome o Edge de cualquier computador (Windows, Mac, Linux), no en Safari, Firefox ni celulares.

- **Sin internet:** después de abrirla una vez, queda guardada en el navegador y funciona sin conexión. Desde Chrome también se puede instalar como app (ícono de instalar en la barra de direcciones).
- **Registros:** en la versión en línea se guardan en el navegador de cada persona. Usa **Descargar resumen** o **Descargar historial** para conservarlos. La versión local (`ds4-test`) los guarda en `data/`.
- **Deploy automático:** cada push o merge a `main` publica la nueva versión con GitHub Actions (`.github/workflows/deploy.yml`) en uno o dos minutos.

## Qué hay que llevar

- La MacBook con Google Chrome (ya está instalado).
- Un cable USB **de datos** que funcione: micro-USB para el DS4, con un adaptador USB-C si hace falta. Los cables que solo cargan no sirven.
- Cerrar Steam antes de empezar, porque puede quedarse con el control.

## Registro, historial y resumen para ChatGPT

Todo se guarda solo en la carpeta `data/` del proyecto:

| Archivo | Contenido |
|---|---|
| `data/resumen.md` | Resumen legible del último estado de cada control. **Es el que conviene compartir con ChatGPT.** |
| `data/historial.jsonl` | Una línea JSON por cada prueba terminada, con todas las métricas. Sirve para ver la evolución. |
| `data/controles.json` | Nombre (alias), modelo, placa y última prueba de cada control, por MAC. |

En la pantalla de inicio (clic en “Diagnóstico DS4”) está la lista **Mis controles** y el botón **Descargar resumen para ChatGPT**. El nombre se puede cambiar en el informe.

La MAC solo se lee por USB. Si conectas un control solo por Bluetooth, no se puede identificar ni guardar en su historial.

## Bluetooth: una advertencia importante

Para la prueba por Bluetooth hay que emparejar el control con la Mac: mantén **Share + PS** unos 3 s hasta que la luz parpadee rápido, y luego ve a Ajustes del Sistema › Bluetooth.

Al hacerlo, **el control se desvincula de la PS4** con la que estaba emparejado. Para volver a vincularlo basta conectarlo con cable a la PS4 y pulsar PS. Si no quieres hacerlo, salta el paso con **Omitir Bluetooth**.

Al terminar puedes borrar el control en Ajustes › Bluetooth (botón ⓘ › Olvidar).

## Qué mide y qué no

| Área | Cómo |
|---|---|
| Modelo V1 / V2 | Product ID (05C4 = CUH-ZCT1, 09CC = CUH-ZCT2) |
| Placa, firmware, hardware | Informe de firmware 0xA3 y tabla de placas JDM de dualshock.tools |
| MAC y última consola vinculada | Informe 0x12 (solo por USB) |
| Autenticidad | Evidencias, no certezas (ver abajo) |
| Botones, cruceta, L2/R2 analógicos | Se aprueba cuando cada entrada se detecta |
| Deriva de sticks | Centro medido en 3 s de reposo, ruido pico a pico, zona muerta recomendada |
| Rango y circularidad | 36 sectores al girar el stick |
| Retorno al centro | Desvío 0,5 s después de soltar el stick |
| Touchpad | Cobertura de la superficie y detección de dos dedos |
| Giroscopio y acelerómetro | Ruido en reposo, 1 g en reposo, picos al girar |
| Vibración y barra LED | El control vibra o se ilumina y tú confirmas lo que notas |
| Batería | Nivel y estado de carga |
| Conexión | Reportes/s, cortes y desconexiones, por USB y por Bluetooth |

**Lo que no se puede medir por software:**
- **Salud o capacidad de la batería.** El control no la informa. Solo se puede estimar con una descarga completa; 5–8 h con luz baja es normal en una batería sana.
- **Número de serie.** No se puede leer sin escribir en el control. Revisa la etiqueta trasera.

### Autenticidad

El informe lista evidencias y resume el nivel de sospecha como **baja / media / alta**. Nunca afirma que un control sea "original al 100 %".

- **Indicios fuertes:**
  - El informe de firmware 0xA3 no responde o tiene un formato incorrecto.
  - El informe 0x81 no responde (es el método de dualshock.tools).
  - La calibración del IMU tiene valores nulos.
- **Indicios débiles:**
  - La placa no está catalogada, o la placa no corresponde al PID (por ejemplo, una placa V1 en un control que dice ser V2).
  - La fecha de compilación del firmware tiene un formato extraño.
  - Las coordenadas del touchpad salen del rango.
  - El control no pasa al reporte Bluetooth completo.
- **Sin valor como prueba:** el VID/PID, porque los clones lo copian.

Complementa siempre con la **revisión física** que aparece al final del informe.

### Umbrales

Están en el objeto `LIMITS`, al principio del script en `app/index.html`. Puedes ajustarlos después de probar algunos controles conocidos.

**Sticks** (escala de 0 a 255, centro en 128):

| Métrica | Aprobado | Revisar | Falla |
|---|---|---|---|
| Deriva | ≤ 6 | ≤ 12 | > 12 |
| Ruido | ≤ 3 | ≤ 6 | > 6 |
| Circularidad | ≤ 8 % | ≤ 15 % | > 15 % |
| Rango (radio) | ≥ 120 | ≥ 100 | < 100 |
| Retorno | ≤ 8 | ≤ 14 | > 14 |

**Estado:**
- **Con fallas:** alguna falla en un componente crítico (botones, sticks, gatillos, USB, carga).
- **Funciona con detalles:** alguna advertencia en un componente crítico, una falla en uno secundario o una sospecha alta de imitación.
- **Incompleto:** quedaron sin probar 2 o más componentes críticos.
- **Buen estado:** todo lo probado está dentro de rango.

## Seguridad

- La herramienta solo usa **lecturas** de informes de característica (GET 0x02, 0x05, 0x12, 0x81, 0x86, 0xA3).
- Los únicos envíos son los informes de salida 0x05 (USB) y 0x11 (Bluetooth): vibración y color de la barra. Son temporales.
- **Nunca** llama a `sendFeatureReport`. Por eso no puede escribir firmware, flash, NVS, calibración, número de serie ni vinculación.
- Se descartó usar dualshock.tools tal cual por dos motivos: al conectar envía una escritura (SET 0x08) y manda datos del control (incluida la MAC) a un servidor externo.

## Archivos

- `app/index.html`: toda la aplicación (HTML, CSS y JS en un solo archivo, sin dependencias).
- `bin/ds4-test`: lanzador. Levanta `bin/server.py` en 127.0.0.1:8766 y abre Chrome. WebHID exige localhost; no funciona abriendo el archivo directamente.
- `bin/server.py`: servidor local (solo librería estándar de Python). Sirve la app y guarda los archivos de `data/`. Solo acepta peticiones de la propia página.

Basado en información de [dualshock-tools](https://github.com/dualshock-tools/dualshock-tools.github.io) (MIT) y del driver `hid-playstation` de Linux.
