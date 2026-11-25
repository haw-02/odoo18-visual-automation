{
    "name": "Automatizaciones visuales",
    "version": "18.0.1.8.0",
    "license": "LGPL-3",
    "depends": ["base_automation"],
    "application": True,
    "data": ["views/canvas_data.xml", "views/execution.xml", "views/menu.xml", "views/rule_form.xml"],
    "assets": {
        "web.assets_backend": ["visual_automation/static/src/*"],
    },
}
