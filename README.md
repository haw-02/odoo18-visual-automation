# Automatizaciones visuales para Odoo 18

`visual_automation` agrega un editor de workflows a Odoo 18 Enterprise. Desde un mapa de nodos puedes definir cuándo empieza una automatización, qué condiciones debe cumplir un registro y qué acciones se ejecutan.

## Funciones

- Disparadores de Odoo y ejecución manual desde el editor.
- Menú de **Pasos rápidos** para agregar acciones como crear una actividad, actualizar un registro, crear un registro o enviar un correo mediante una plantilla.
- Nodos **IF** y **Switch** para dirigir el flujo según condiciones. Un nodo también puede tener varias salidas para iniciar ramas independientes.
- Conexiones editables y navegación por el mapa con el botón central del ratón.
- Historial de ejecuciones e indicadores visuales de pasos pendientes, completados y con error.

## Instalación

1. Copia la carpeta `visual_automation/` a un directorio incluido en el `addons_path` de Odoo 18 Enterprise. El módulo depende de `base_automation`.
2. Reinicia el servicio de Odoo para que detecte el módulo.
3. Con una cuenta administradora, activa el modo desarrollador y ve a **Aplicaciones → Actualizar lista de aplicaciones**.
4. Busca e instala **Automatizaciones visuales**. Luego abre **Automatizaciones → Workflows** desde el menú de aplicaciones.

## Prueba rápida dentro de Odoo

1. Crea un workflow para el modelo **Contacto** y configura el disparador **Manual**.
2. Desde **Pasos rápidos**, agrega **Crear actividad**. Configura el resumen y el usuario responsable, y comprueba que el paso esté conectado en el mapa.
3. Guarda el workflow, pulsa **Ejecutar manualmente** y elige un contacto de prueba si se te pide.
4. Revisa el resultado de la ejecución y abre el contacto para comprobar la actividad en su área de seguimiento (chatter).

## Estructura del módulo

- [`models.py`](visual_automation/models.py) extiende los modelos de Odoo en Python.
- [`views/`](visual_automation/views/) contiene las vistas y los datos XML de configuración del módulo.
- [`static/src/`](visual_automation/static/src/) contiene el editor en JavaScript con OWL, sus plantillas XML y sus estilos SCSS.

La licencia declarada en el [manifiesto](visual_automation/__manifest__.py) es LGPL-3.
