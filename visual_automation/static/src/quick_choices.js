/** @odoo-module **/

import { Component, onMounted, onWillStart, useRef, useState } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { useService } from "@web/core/utils/hooks";
import { FormViewDialog } from "@web/views/view_dialogs/form_view_dialog";

const models = [
    { value: "res.partner", title: "Contactos", icon: "fa-address-book-o", detail: "Clientes y proveedores" },
    { value: "sale.order", title: "Pedidos de venta", icon: "fa-shopping-cart", detail: "Cotizaciones y pedidos" },
    { value: "crm.lead", title: "CRM", icon: "fa-handshake-o", detail: "Leads y oportunidades" },
    { value: "project.task", title: "Tareas", icon: "fa-check-square-o", detail: "Tareas de proyectos" },
];

const triggers = [
    { value: "manual", title: "Manual", icon: "fa-hand-pointer-o", detail: "Ejecuta la regla cuando tú decidas" },
    { value: "on_create_or_write", title: "Al guardar", icon: "fa-save", detail: "Al crear o guardar cambios" },
    { value: "on_time", title: "Según una fecha", icon: "fa-calendar", detail: "Antes o después de una fecha del registro" },
    { value: "on_time_created", title: "Después de crear", icon: "fa-clock-o", detail: "Una vez transcurrido un plazo" },
    { value: "on_time_updated", title: "Después de un cambio", icon: "fa-history", detail: "Cuenta desde la última actualización" },
];

export const actionChoices = [
    { value: "multi", title: "Varias acciones", icon: "fa-list-ul", detail: "Agrupar acciones de Odoo en un solo nodo" },
    { value: "next_activity", title: "Crear actividad", icon: "fa-check-square-o", detail: "Asignar un seguimiento a una persona" },
    { value: "mail_post", title: "Enviar correo", icon: "fa-envelope-o", detail: "Usar una plantilla de correo" },
    { value: "object_write", title: "Actualizar registro", icon: "fa-pencil", detail: "Cambiar el valor de un campo" },
    { value: "object_create", title: "Crear registro", icon: "fa-plus", detail: "Generar un registro nuevo" },
];

class QuickChoices extends Component {
    static template = "visual_automation.QuickChoices";
    static props = { record: Object, readonly: Boolean, kind: String };

    setup() {
        this.orm = useService("orm");
        this.state = useState({ modelChoices: [], busy: false });
        if (this.props.kind === "model") {
            onWillStart(async () => {
                const records = await this.orm.searchRead("ir.model", [
                    ["model", "in", models.map(({ value }) => value)],
                ], ["model", "display_name"]);
                const byModel = new Map(records.map((row) => [row.model, row]));
                this.state.modelChoices = models.filter(({ value }) => byModel.has(value)).map((choice) => ({
                    ...choice,
                    record: byModel.get(choice.value),
                }));
            });
        }
    }

    get field() {
        return { model: "model_id", trigger: "trigger", action: "state" }[this.props.kind];
    }

    get choices() {
        if (this.props.kind === "model") {
            return this.state.modelChoices;
        }
        const available = new Set(this.props.record.fields[this.field].selection.map(([value]) => value));
        return (this.props.kind === "trigger" ? triggers : actionChoices).filter(({ value }) =>
            value === "manual" || available.has(value)
        );
    }

    isSelected(choice) {
        if (this.props.kind === "trigger" && this.props.record.data.x_visual_manual_trigger) {
            return choice.value === "manual";
        }
        const value = this.props.record.data[this.field];
        return choice.record ? value?.[0] === choice.record.id : value === choice.value;
    }

    async choose(choice) {
        if (this.state.busy || this.isSelected(choice)) {
            return;
        }
        this.state.busy = true;
        try {
            const value = choice.record ? [choice.record.id, choice.record.display_name] : choice.value;
            if (this.props.kind === "trigger") {
                const manual = value === "manual";
                await this.props.record.update({
                    x_visual_manual_trigger: manual,
                    trigger: manual ? "on_create_or_write" : value,
                    ...(manual && { active: false }),
                });
            } else {
                await this.props.record.update({ [this.field]: value });
                if (this.props.kind === "model" && this.props.record.data.x_visual_manual_trigger) {
                    await this.props.record.update({ trigger: "on_create_or_write" });
                }
            }
            if (this.props.kind === "action" && value === "mail_post") {
                await this.props.record.update({ mail_post_method: "email" });
            }
        } finally {
            this.state.busy = false;
        }
    }
}

registry.category("view_widgets").add("visual_automation_quick_choices", {
    component: QuickChoices,
    extractProps: ({ options }) => ({ kind: options.kind }),
});

class SectionStart extends Component {
    static template = "visual_automation.SectionStart";
    static props = { record: Object, readonly: Boolean };

    setup() {
        const anchor = useRef("anchor");
        onMounted(() => {
            requestAnimationFrame(() => {
                anchor.el?.scrollIntoView({ block: "start" });
            });
        });
    }
}

registry.category("view_widgets").add("visual_automation_section_start", { component: SectionStart });

class MailMessage extends Component {
    static template = "visual_automation.MailMessage";
    static props = { record: Object, readonly: Boolean };

    setup() {
        this.orm = useService("orm");
        this.dialog = useService("dialog");
    }

    async open(create) {
        const action = this.props.record;
        const templateId = !create && action.data.template_id?.[0];
        const [view] = await this.orm.searchRead("ir.ui.view", [
            ["name", "=", "visual.automation.mail.form"],
            ["model", "=", "mail.template"],
        ], ["id"], { limit: 1 });
        this.dialog.add(FormViewDialog, {
            title: templateId ? "Editar mensaje de correo" : "Redactar mensaje de correo",
            resModel: "mail.template",
            resId: templateId || false,
            viewId: view?.id || false,
            context: {
                default_model_id: action.data.model_id[0],
                default_use_default_to: true,
            },
            onRecordSaved: async (template) => {
                await action.update({ template_id: [template.resId, template.data.name] });
            },
        });
    }
}

registry.category("view_widgets").add("visual_automation_mail_message", { component: MailMessage });
