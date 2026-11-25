/** @odoo-module **/

import { Component, onMounted, onWillStart, onWillUnmount, useExternalListener, useRef, useState } from "@odoo/owl";
import { ConfirmationDialog } from "@web/core/confirmation_dialog/confirmation_dialog";
import { Dialog } from "@web/core/dialog/dialog";
import { _t } from "@web/core/l10n/translation";
import { registry } from "@web/core/registry";
import { useService } from "@web/core/utils/hooks";
import { SelectCreateDialog } from "@web/views/view_dialogs/select_create_dialog";
import { actionChoices } from "./quick_choices";

const runIcons = {
    Completada: { icon: "fa-check", tone: "success" },
    Error: { icon: "fa-times", tone: "error" },
    Pendiente: { icon: "fa-clock-o", tone: "pending" },
    Ejecutando: { icon: "fa-spinner", tone: "running" },
    Omitida: { icon: "fa-minus", tone: "neutral" },
    Cancelada: { icon: "fa-ban", tone: "neutral" },
    "No aplica": { icon: "fa-minus", tone: "neutral" },
};

class RunStatus extends Component {
    static template = "visual_automation.RunStatus";
    static props = { value: String };

    get appearance() {
        return runIcons[this.props.value] || runIcons.Omitida;
    }
}

function useRunPolling(refresh, isEnabled, interval = 4000) {
    let timer;
    let busy = false;
    onMounted(() => {
        timer = setInterval(async () => {
            if (busy || document.hidden || !isEnabled()) {
                return;
            }
            busy = true;
            try {
                await refresh();
            } catch {
                // The next refresh can recover from a temporary connection failure.
            } finally {
                busy = false;
            }
        }, interval);
    });
    onWillUnmount(() => clearInterval(timer));
}

class ExecutionDialog extends Component {
    static template = "visual_automation.ExecutionDialog";
    static components = { Dialog, RunStatus };
    static props = {
        close: Function, title: String, preview: { optional: true },
        runs: { type: Array, optional: true }, loadRuns: { type: Function, optional: true },
    };

    setup() {
        this.state = useState({ runs: this.props.runs || [] });
        useRunPolling(async () => { this.state.runs = await this.props.loadRuns(); }, () => Boolean(this.props.loadRuns));
    }

    mailText(html) {
        const template = document.createElement("template");
        template.innerHTML = html || "";
        for (const br of template.content.querySelectorAll("br")) {
            br.replaceWith("\n");
        }
        return [...template.content.childNodes].map((node) => node.textContent).join("\n").trim();
    }
}

class ConnectionsDialog extends Component {
    static template = "visual_automation.ConnectionsDialog";
    static components = { Dialog };
    static props = { close: Function, node: Object, otherNodes: Array, parents: Array, outputs: Object, save: Function };

    setup() {
        this.state = useState({ parents: [...this.props.parents], outputs: { ...this.props.outputs }, saving: false });
    }

    toggle(id) {
        const index = this.state.parents.indexOf(id);
        if (index < 0) {
            this.state.parents.push(id);
        } else {
            this.state.parents.splice(index, 1);
        }
    }

    async save() {
        this.state.saving = true;
        try {
            const outputs = Object.fromEntries(this.state.parents.filter((id) => this.state.outputs[id])
                .map((id) => [id, this.state.outputs[id]]));
            await this.props.save([...this.state.parents], outputs);
            this.props.close();
        } finally {
            this.state.saving = false;
        }
    }
}

class DecisionDialog extends Component {
    static template = "visual_automation.DecisionDialog";
    static components = { Dialog };
    static props = { close: Function, kind: String, fields: Array, decision: Object, save: Function };

    setup() {
        const decision = this.props.decision;
        this.state = useState({
            name: decision.name || (this.props.kind === "if" ? "IF" : "Switch"),
            field: decision.field || "",
            cases: (decision.cases || []).map((item) => ({ ...item, value: String(item.value) })),
            saving: false, error: "",
        });
        this.nextCase = Math.max(0, ...this.state.cases.map(({ key }) => Number(key.split("-")[1]) || 0)) + 1;
        if (!this.state.cases.length) {
            this.addCase();
        }
    }

    get field() {
        return this.props.fields.find(({ name }) => name === this.state.field);
    }

    get numeric() {
        return ["integer", "float", "monetary"].includes(this.field?.type);
    }

    addCase() {
        const number = this.nextCase++;
        this.state.cases.push({
            key: this.props.kind === "if" ? "yes" : `case-${number}`,
            label: this.props.kind === "if" ? "Sí" : `Caso ${number}`, operator: "=", value: "",
        });
    }

    setField(event) {
        this.state.field = event.target.value;
        for (const item of this.state.cases) {
            item.operator = "=";
            item.value = this.field?.type === "boolean" ? "true" : "";
        }
    }

    async save() {
        this.state.error = "";
        if (!this.field || !this.state.name.trim() || this.state.cases.some((item) =>
            !item.label.trim() || item.value === "" || (this.numeric && !Number.isFinite(Number(item.value)))
        )) {
            this.state.error = "Completa el nombre, el campo y el valor de cada salida.";
            return;
        }
        this.state.saving = true;
        try {
            const saved = await this.props.save({
                kind: this.props.kind, name: this.state.name.trim(), field: this.state.field,
                cases: this.state.cases.map((item) => ({
                    ...item, label: item.label.trim(),
                    value: this.numeric ? Number(item.value) : this.field.type === "boolean" ? item.value === "true" : item.value,
                })),
            });
            if (saved) {
                this.props.close();
            }
        } finally {
            this.state.saving = false;
        }
    }
}

function decisionPorts(decision) {
    if (!decision) {
        return [];
    }
    return decision.kind === "if"
        ? [{ key: "yes", label: "Sí" }, { key: "no", label: "No" }]
        : [...decision.cases, { key: "default", label: "Sin coincidencia" }];
}

class AutomationEditor extends Component {
    static template = "visual_automation.Editor";
    static components = { RunStatus };

    setup() {
        this.orm = useService("orm");
        this.quickSteps = [
            { value: "if", title: "IF", icon: "fa-code-fork", detail: "Elige entre Sí y No" },
            { value: "switch", title: "Switch", icon: "fa-sitemap", detail: "Elige una salida según el caso" },
            ...actionChoices,
            { value: "other", title: "Otra acción", icon: "fa-ellipsis-h", detail: "Ver todos los tipos de Odoo" },
        ];
        this.action = useService("action");
        this.dialog = useService("dialog");
        this.notification = useService("notification");
        this.state = useState({
            page: "home", rules: [], selected: null, actions: [], detached: [], latestRun: null, runningRuleId: null,
            activeSteps: {}, mapPositions: {}, zoom: 1, connectionPointer: null, panning: false,
            query: "", saving: false, connection: null,
        });
        this.context = { active_test: false };
        this.graphCanvas = useRef("graphCanvas");
        this.graphViewport = useRef("graphViewport");
        useExternalListener(window, "pointermove", this.moveNode.bind(this));
        useExternalListener(window, "pointerup", this.finishNodeMove.bind(this));
        useExternalListener(window, "pointercancel", this.finishNodeMove.bind(this));
        useExternalListener(window, "blur", this.finishPan.bind(this));
        const bus = useService("bus_service");
        const progress = (event) => this.onStepProgress(event);
        onMounted(() => {
            bus.subscribe("visual_automation.step_progress", progress);
            bus.start();
        });
        onWillUnmount(() => {
            bus.unsubscribe("visual_automation.step_progress", progress);
            for (const timer of Object.values(this.stepTimers)) {
                clearTimeout(timer);
            }
        });
        this.stepTimers = {};
        this.helperIds = {};
        this.progressCursors = {};
        this.lastStepProgress = {};
        useRunPolling(() => this.refreshLatestRun(), () => this.state.page === "workflows" && this.state.selected?.x_visual_tracking);
        useRunPolling(() => this.pollProgress(), () => this.state.page === "workflows" && this.state.selected?.x_visual_tracking, 1200);
        onWillStart(async () => {
            const fields = await this.orm.call("base.automation", "fields_get", [["trigger"]]);
            this.triggers = Object.fromEntries(fields.trigger.selection);
            await this.refresh();
        });
    }

    get filteredRules() {
        const query = this.state.query.trim().toLowerCase();
        return this.state.rules.filter((rule) => rule.name.toLowerCase().includes(query));
    }

    get topology() {
        const graph = {};
        const outputs = {};
        let previous = [];
        let group = [];
        for (const [index, step] of this.state.actions.entries()) {
            if (index && !step.x_visual_parallel) {
                previous = group;
                group = [];
            }
            graph[step.id] = step.x_visual_dependencies ? JSON.parse(step.x_visual_dependencies) : previous;
            outputs[step.id] = JSON.parse(step.x_visual_route_inputs || "{}");
            group.push(step.id);
        }
        return { graph, outputs };
    }

    get branchDiagram() {
        const rule = this.state.selected;
        const filtered = [rule.filter_pre_domain, rule.filter_domain].some((domain) => domain && domain !== "[]");
        const trigger = { id: "trigger", kind: "trigger", name: rule.x_visual_manual_trigger ? "Manual" : this.triggers[rule.trigger] || "Sin configurar",
            icon: "fa-bolt", ports: [{ key: "", label: "Salida" }], parents: [] };
        const condition = { id: "condition", kind: "condition", name: filtered ? "Filtros configurados" : "Todos los registros",
            icon: "fa-filter", ports: [{ key: "", label: "Salida" }], parents: ["trigger"] };
        const { graph, outputs } = this.topology;
        const columns = [[trigger], [condition]];
        const depths = new Map([["trigger", 0], ["condition", 1]]);
        const remaining = this.state.actions.map((step) => ({
            ...step, kind: "action", parents: step.x_visual_graph_disconnected ? [] : graph[step.id].length ? graph[step.id] : ["condition"],
            inputs: outputs[step.id], icon: this.actionIcon(step),
            ports: this.decision(step) ? this.ports(step) : [{ key: "", label: "Salida" }],
        }));
        while (remaining.length) {
            const ready = remaining.filter((node) => node.parents.every((id) => depths.has(id)));
            if (!ready.length) {
                break;
            }
            for (const node of ready) {
                const depth = node.parents.length ? 1 + Math.max(...node.parents.map((id) => depths.get(id))) : 2;
                (columns[depth] ||= []).push(node);
                depths.set(node.id, depth);
                remaining.splice(remaining.indexOf(node), 1);
            }
        }
        if (remaining.length) {
            columns.push(remaining.map((node) => ({ ...node, parents: [] })));
        }
        const nodeHeight = (node) => Math.max(114, 88 + node.ports.length * 23);
        const colHeight = (col) => col.reduce((height, node) => height + nodeHeight(node) + 34, 0) - 34;
        const autoHeight = Math.max(420, 80 + Math.max(...columns.map(colHeight)));
        const nodes = columns.flatMap((col, depth) => {
            let y = (autoHeight - colHeight(col)) / 2;
            return col.map((node) => {
                const position = this.state.mapPositions[node.id] || { x: 36 + depth * 270, y };
                const height = nodeHeight(node);
                y += height + 34;
                return { ...node, ...position, height };
            });
        });
        const byId = new Map(nodes.map((node) => [node.id, node]));
        const edges = nodes.flatMap((node) => node.parents.map((id) => {
            const parent = byId.get(id);
            const output = node.inputs?.[id] || "";
            const portIndex = Math.max(0, parent.ports.findIndex(({ key }) => key === output));
            const x = parent.x + 200;
            const y = parent.y + 82 + 23 * portIndex;
            const destY = node.y + 43;
            const bend = Math.max(33, (node.x - x) / 2);
            return {
                id: `${id}-${node.id}`, source: parent, target: node, label: parent.ports.find(({ key }) => key === output)?.label,
                x: (x + node.x) / 2, y: (y + destY) / 2,
                path: `M ${x} ${y} C ${x + bend} ${y}, ${node.x - bend} ${destY}, ${node.x} ${destY}`,
            };
        }));
        return {
            width: Math.max(720, ...nodes.map((node) => node.x + 240)),
            height: Math.max(autoHeight, ...nodes.map((node) => node.y + node.height + 40)), nodes, edges,
        };
    }

    changeZoom(delta) {
        this.state.zoom = Math.round(Math.max(.55, Math.min(1.45, this.state.zoom + delta)) * 100) / 100;
    }

    preventMiddleDefault(event) {
        if (event.button === 1) {
            event.preventDefault();
        }
    }

    beginPan(event) {
        const viewport = this.graphViewport.el;
        if (event.button !== 1 || !viewport) {
            return;
        }
        event.preventDefault();
        this.panDrag = {
            pointer: event.pointerId, x: event.clientX, y: event.clientY,
            left: viewport.scrollLeft, top: viewport.scrollTop,
        };
        this.state.panning = true;
    }

    finishPan() {
        this.panDrag = null;
        this.state.panning = false;
    }

    beginNodeMove(event, node) {
        if (event.button !== 0 || event.target.closest("button")) {
            return;
        }
        event.preventDefault();
        this.nodeDrag = {
            id: node.id, ruleId: this.state.selected.id, x: node.x, y: node.y,
            pointer: event.pointerId, startX: event.clientX, startY: event.clientY, changed: false,
        };
    }

    moveNode(event) {
        const pan = this.panDrag;
        if (pan?.pointer === event.pointerId) {
            if (!(event.buttons & 4) || !this.graphViewport.el) {
                this.finishPan();
                return;
            }
            this.graphViewport.el.scrollLeft = pan.left + pan.x - event.clientX;
            this.graphViewport.el.scrollTop = pan.top + pan.y - event.clientY;
            this.updateConnector(event);
            return;
        }
        this.updateConnector(event);
        const drag = this.nodeDrag;
        if (!drag || drag.pointer !== event.pointerId || drag.ruleId !== this.state.selected?.id) {
            return;
        }
        drag.changed = true;
        this.state.mapPositions[drag.id] = {
            x: Math.max(12, Math.round(drag.x + (event.clientX - drag.startX) / this.state.zoom)),
            y: Math.max(12, Math.round(drag.y + (event.clientY - drag.startY) / this.state.zoom)),
        };
    }

    async finishNodeMove(event) {
        if (this.panDrag?.pointer === event.pointerId && (event.button === 1 || event.type === "pointercancel")) {
            this.finishPan();
            return;
        }
        const drag = this.nodeDrag;
        if (!drag || drag.pointer !== event.pointerId) {
            return;
        }
        this.nodeDrag = null;
        if (drag.changed && this.state.selected?.id === drag.ruleId) {
            await this.saveMapPositions(drag.ruleId);
        }
    }

    async saveMapPositions(ruleId) {
        const saved = JSON.stringify({ version: 2, nodes: this.state.mapPositions });
        await this.orm.write("base.automation", [ruleId], { x_visual_canvas_positions: saved });
        const rule = this.state.rules.find(({ id }) => id === ruleId);
        if (rule) {
            rule.x_visual_canvas_positions = saved;
        }
    }

    resetLayout(rule) {
        this.state.zoom = 1;
        this.state.mapPositions = {};
        return this.saveMapPositions(rule.id);
    }


    async refresh() {
        const selectedId = this.state.selected?.id;
        this.state.rules = await this.orm.searchRead(
            "base.automation", [],
            ["name", "model_id", "model_name", "active", "trigger", "filter_pre_domain", "filter_domain",
                "action_server_ids", "x_visual_manual_trigger", "x_visual_manual_current_user", "x_visual_tracking", "x_visual_canvas_positions"],
            { context: this.context, order: "name, id" }
        );
        await this.select(this.state.rules.find((rule) => rule.id === selectedId));
    }

    async select(rule) {
        this.cancelConnection();
        this.finishPan();
        if (this.state.selected?.id !== rule?.id) {
            this.state.zoom = 1;
        }
        const positions = JSON.parse(rule?.x_visual_canvas_positions || "{}");
        this.state.mapPositions = positions.version === 2 ? positions.nodes : {};
        this.state.selected = rule || null;
        this.state.actions = [];
        this.state.detached = [];
        if (this.state.latestRun?.x_rule_id?.[0] !== rule?.id) {
            this.state.latestRun = null;
        }
        if (rule) {
            const actions = await this.orm.searchRead("ir.actions.server", [
                "|", "|", ["id", "in", rule.action_server_ids], ["x_visual_detached_rule_id", "=", rule.id],
                ["x_visual_managed_rule_id", "=", rule.id],
            ], ["name", "base_automation_id", "x_visual_managed_rule_id", "x_visual_detached_rule_id",
                "x_visual_dispatcher_rule_id", "x_visual_wait_minutes", "x_visual_parallel", "x_visual_dependencies", "state",
                "x_visual_decision", "x_visual_route_inputs", "x_visual_graph_disconnected", "sequence"], { context: this.context, order: "sequence, id" });
            if (this.state.selected?.id === rule.id) {
                this.state.actions = actions.filter((step) => !step.x_visual_dispatcher_rule_id &&
                    (step.base_automation_id?.[0] === rule.id || step.x_visual_managed_rule_id?.[0] === rule.id));
                this.state.detached = actions.filter((step) => step.x_visual_detached_rule_id?.[0] === rule.id);
                await this.refreshLatestRun(rule);
                if (rule.x_visual_tracking && !(rule.id in this.progressCursors)) {
                    await this.pollProgress(rule, true).catch(() => {});
                }
            }
        }
    }

    async loadRuns(rule, limit) {
        const runs = await this.orm.searchRead("x_visual_automation_run", [["x_rule_id", "=", rule.id]],
            ["x_rule_id", "x_name", "x_due", "x_status", "x_data", "create_date"], { order: "id desc", limit });
        return runs.map((run) => ({ ...run, steps: JSON.parse(run.x_data).steps }));
    }

    async refreshLatestRun(rule = this.state.selected) {
        if (!rule?.x_visual_tracking) {
            return;
        }
        const [latest] = await this.loadRuns(rule, 1);
        if (this.state.selected?.id === rule.id) {
            this.state.latestRun = latest || null;
        }
    }

    stepStatus(step) {
        if (this.isStepRunning(step)) {
            return "Ejecutando";
        }
        if (this.state.runningRuleId === this.state.selected?.id) {
            return null;
        }
        return this.state.latestRun?.steps.find(({ id }) => id === step.id)?.status;
    }

    isStepRunning(step) {
        return Boolean(this.state.activeSteps[step.id]);
    }

    onStepProgress(event) {
        if (event.ruleId !== this.state.selected?.id) {
            return;
        }
        const key = event.stepId;
        const seen = this.lastStepProgress[key];
        if (seen && (seen.runId > event.runId || (seen.runId === event.runId && (!seen.active || event.active)))) {
            return;
        }
        const current = this.state.activeSteps[key];
        if (!event.active && current?.runId !== event.runId) {
            return;
        }
        this.lastStepProgress[key] = event;
        clearTimeout(this.stepTimers[key]);
        if (event.active) {
            this.state.activeSteps[key] = { runId: event.runId, since: Date.now() };
        }
        this.stepTimers[key] = setTimeout(() => {
            delete this.state.activeSteps[key];
            delete this.stepTimers[key];
        }, event.active ? 120000 : Math.max(0, 650 - (Date.now() - current.since)));
    }

    async pollProgress(rule = this.state.selected, initialize = false) {
        if (!rule || (!initialize && !(rule.id in this.progressCursors))) {
            return;
        }
        const { cursor, events } = await this.executeHelper("Leer progreso visual", rule, {
            visual_progress_init: initialize, visual_progress_cursor: this.progressCursors[rule.id] || 0,
        });
        this.progressCursors[rule.id] = Math.max(cursor, this.progressCursors[rule.id] || 0);
        for (const event of events) {
            this.onStepProgress(event);
        }
    }

    async formView(name, model) {
        const [view] = await this.orm.searchRead("ir.ui.view", [
            ["name", "=", name],
            ["model", "=", model],
        ], ["id"], { limit: 1 });
        return view?.id || false;
    }

    async edit(rule, section) {
        const viewId = await this.formView("visual.automation.rule.form", "base.automation");
        const knownIds = new Set(this.state.rules.map(({ id }) => id));
        return this.action.doAction({
            type: "ir.actions.act_window",
            name: rule ? rule.name : "Nueva automatización",
            res_model: "base.automation",
            res_id: rule?.id || false,
            views: [[viewId, "form"]],
            context: { default_active: false, visual_automation_section: section || false },
            target: "new",
        }, { onClose: async () => {
            await this.refresh();
            if (!rule) {
                const added = this.state.rules.filter(({ id }) => !knownIds.has(id));
                if (added.length === 1) {
                    this.state.page = "workflows";
                    await this.select(added[0]);
                }
            }
        } });
    }

    actionIcon(step) {
        return this.quickSteps.find(({ value }) => value === (this.decision(step)?.kind || step.state))?.icon || "fa-play";
    }

    decision(step) {
        return step?.x_visual_decision ? JSON.parse(step.x_visual_decision) : null;
    }

    ports(step) {
        return decisionPorts(this.decision(step));
    }

    selectQuickStep(event, preset) {
        const menu = event.currentTarget.closest("details");
        if (menu) {
            menu.open = false;
        }
        return ["if", "switch"].includes(preset.value)
            ? this.editDecision(preset.value)
            : this.editAction(null, preset.value === "other" ? undefined : preset);
    }

    async editAction(step, preset) {
        if (this.decision(step)) {
            return this.editDecision(this.decision(step).kind, step);
        }
        const rule = this.state.selected;
        const viewId = await this.formView("visual.automation.action.form", "ir.actions.server");
        return this.action.doAction({
            type: "ir.actions.act_window",
            name: step?.name || preset?.title || "Agregar acción",
            res_model: "ir.actions.server",
            res_id: step?.id || false,
            context: step ? {} : {
                default_model_id: rule.model_id[0],
                default_name: preset?.title || "Nueva acción",
                ...(rule.x_visual_tracking
                    ? { default_x_visual_managed_rule_id: rule.id }
                    : { default_base_automation_id: rule.id, default_usage: "base_automation" }),
                ...(preset && { default_state: preset.value }),
                ...(preset?.value === "mail_post" && { default_mail_post_method: "email" }),
                default_sequence: Math.max(0, ...this.state.actions.map(({ sequence }) => sequence || 0)) + 10,
            },
            views: [[viewId, "form"]],
            target: "new",
        }, { onClose: () => this.refresh() });
    }

    async editDecision(kind, step) {
        const rule = this.state.selected;
        const fields = await this.orm.call(rule.model_name, "fields_get", [], { attributes: ["string", "type", "selection", "store"] });
        const supported = ["boolean", "selection", "integer", "float", "monetary", "char", "text"];
        this.dialog.add(DecisionDialog, {
            kind, decision: this.decision(step) || {},
            fields: Object.entries(fields).filter(([, field]) => field.store && supported.includes(field.type))
                .map(([name, field]) => ({ name, ...field })).sort((a, b) => a.string.localeCompare(b.string)),
            save: async (decision) => {
                if (step) {
                    const keys = new Set(decisionPorts(decision).map(({ key }) => key));
                    const inUse = this.state.actions.some((node) => {
                        const port = JSON.parse(node.x_visual_route_inputs || "{}")[step.id];
                        return port && !keys.has(port);
                    });
                    if (inUse) {
                        this.notification.add("Desconecta la salida antes de quitar el caso.", { type: "warning" });
                        return false;
                    }
                    await this.orm.write("ir.actions.server", [step.id], {
                        name: decision.name, x_visual_decision: JSON.stringify(decision),
                    });
                } else {
                    if (!rule.x_visual_tracking) {
                        await this.executeHelper("Configurar historial visual", rule, { visual_allow_empty: true });
                    }
                    await this.orm.create("ir.actions.server", [{
                        name: decision.name, model_id: rule.model_id[0], x_visual_managed_rule_id: rule.id,
                        sequence: Math.max(0, ...this.state.actions.map(({ sequence }) => sequence || 0)) + 10,
                        state: "code", code: "action = False", x_visual_decision: JSON.stringify(decision),
                    }]);
                }
                await this.refresh();
                return true;
            },
        });
    }

    async executeHelper(name, rule, context = {}) {
        if (!this.helperIds[name]) {
            const [helper] = await this.orm.searchRead("ir.actions.server", [
                ["name", "=", name], ["model_name", "=", "base.automation"],
            ], ["id"], { limit: 1 });
            this.helperIds[name] = helper.id;
        }
        return this.orm.call("ir.actions.server", "run", [[this.helperIds[name]]], { context: {
            active_model: "base.automation", active_id: rule.id, active_ids: [rule.id], ...context,
        } });
    }

    async editConnections(rule, node) {
        const { graph, outputs } = this.topology;
        this.dialog.add(ConnectionsDialog, {
            node, otherNodes: this.state.actions.filter(({ id }) => id !== node.id)
                .map((parent) => ({ ...parent, ports: this.ports(parent) })),
            parents: graph[node.id] || [], outputs: outputs[node.id] || {},
            save: async (parents, parentOutputs) => {
                await this.ensureTracking(rule);
                await this.executeHelper("Configurar conexiones visuales", rule, {
                    visual_node_id: node.id, visual_parents: parents, visual_parent_outputs: parentOutputs,
                });
                await this.refresh();
            },
        });
    }

    async ensureTracking(rule) {
        if (!rule.x_visual_tracking) {
            await this.executeHelper("Configurar historial visual", rule, { visual_allow_empty: true });
        }
    }

    preview(rule) {
        const showPreview = async (id) => {
            const preview = await this.executeHelper("Previsualizar regla visual", rule, { visual_target_record_id: id });
            this.dialog.add(ExecutionDialog, { title: "Prueba sin ejecutar acciones", preview });
        };
        if (this.usesCurrentUser(rule)) {
            return showPreview(false);
        }
        this.dialog.add(SelectCreateDialog, {
            title: "Elige un registro para la prueba",
            resModel: rule.model_name, noCreate: true, multiSelect: false,
            onSelected: ([id]) => showPreview(id),
        });
    }

    usesCurrentUser(rule) {
        return rule.x_visual_manual_trigger && rule.x_visual_manual_current_user && rule.model_name === "res.users";
    }

    async history(rule) {
        const loadRuns = () => this.loadRuns(rule, 25);
        this.dialog.add(ExecutionDialog, {
            title: "Historial de ejecución",
            runs: await loadRuns(), loadRuns,
        });
    }

    enableTracking(rule) {
        this.dialog.add(ConfirmationDialog, {
            title: "Activar historial y esperas",
            body: "Las próximas ejecuciones se procesarán en segundo plano. Los pasos con espera comenzarán cuando llegue su turno.",
            confirmLabel: "Activar",
            cancelLabel: "Cancelar", cancel: () => {},
            confirm: async () => {
                await this.executeHelper("Configurar historial visual", rule);
                await this.refresh();
            },
        });
    }

    runManual(rule) {
        if (this.usesCurrentUser(rule)) {
            return this.confirmManual(rule, false);
        }
        this.dialog.add(SelectCreateDialog, {
            title: "Elige el registro para ejecutar la regla",
            resModel: rule.model_name, noCreate: true, multiSelect: false,
            onSelected: ([id]) => this.confirmManual(rule, id),
        });
    }

    confirmManual(rule, id) {
        this.dialog.add(ConfirmationDialog, {
                    title: "Ejecutar automatización",
                    body: id ? "Odoo aplicará las acciones conectadas al registro elegido si cumple las condiciones."
                        : "Odoo ejecutará los pasos de este workflow con tu usuario.",
                    confirmLabel: "Ejecutar ahora", cancelLabel: "Cancelar", cancel: () => {},
                    confirm: async () => {
                        this.state.runningRuleId = rule.id;
                        let execution;
                        try {
                            if (!(rule.id in this.progressCursors)) {
                                await this.pollProgress(rule, true).catch(() => {});
                            }
                            execution = await this.executeHelper("Ejecutar regla visual manual", rule, {
                                visual_target_record_id: id,
                            });
                            await this.pollProgress(rule).catch(() => {});
                            await this.refresh();
                        } finally {
                            this.state.runningRuleId = null;
                        }
                        if (execution.status === "Completada") {
                            this.notification.add("Automatización completada.", { type: "success" });
                        } else if (execution.status === "Pendiente") {
                            this.notification.add("La automatización espera el siguiente paso programado.", { type: "info" });
                        } else {
                            this.notification.add("Consulta el resultado de la ejecución en Historial.", { type: "warning" });
                        }
                    },
        });
    }

    startConnection(event, source, output, label) {
        const current = this.state.connection;
        this.state.connection = current?.source === source && current.output === output ? null : { source, output, label };
        this.updateConnector(event);
    }

    dragConnection(event, source, output, label) {
        event.stopPropagation();
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", "visual-automation-connection");
        const ghost = document.createElement("canvas");
        ghost.width = ghost.height = 1;
        event.dataTransfer.setDragImage(ghost, 0, 0);
        this.state.connection = { source, output, label };
        this.updateConnector(event);
    }

    cancelConnection() {
        this.state.connection = null;
        this.state.connectionPointer = null;
    }

    updateConnector(event) {
        if (!this.state.connection || !this.graphCanvas.el) {
            return;
        }
        const bounds = this.graphCanvas.el.getBoundingClientRect();
        this.state.connectionPointer = {
            x: (event.clientX - bounds.left) / this.state.zoom,
            y: (event.clientY - bounds.top) / this.state.zoom,
        };
    }

    connectorPreview(diagram) {
        const connection = this.state.connection;
        const pointer = this.state.connectionPointer;
        const source = connection && diagram.nodes.find(({ id }) => id === connection.source);
        if (!source || !pointer) {
            return "";
        }
        const port = Math.max(0, source.ports.findIndex(({ key }) => key === connection.output));
        const startX = source.x + 200;
        const startY = source.y + 82 + 23 * port;
        const bend = Math.max(22, (pointer.x - startX) / 2);
        return `M ${startX} ${startY} C ${startX + bend} ${startY}, ${pointer.x - bend} ${pointer.y}, ${pointer.x} ${pointer.y}`;
    }

    async connectNode(rule, target) {
        const connection = this.state.connection;
        if (!connection || target.id === connection.source || this.state.saving) {
            return;
        }
        this.cancelConnection();
        const { graph, outputs } = this.topology;
        const parents = connection.source === "condition" ? []
            : [...new Set([...(target.x_visual_dependencies ? graph[target.id] : []), connection.source])];
        const selectedOutputs = { ...outputs[target.id] };
        selectedOutputs[connection.source] = connection.output;
        this.state.saving = true;
        try {
            await this.ensureTracking(rule);
            await this.executeHelper("Configurar conexiones visuales", rule, {
                visual_node_id: target.id, visual_parents: parents, visual_parent_outputs: selectedOutputs,
            });
            await this.refresh();
        } finally {
            this.state.saving = false;
        }
    }

    async disconnectEdge(rule, edge) {
        if (this.state.saving) {
            return;
        }
        this.cancelConnection();
        const { graph, outputs } = this.topology;
        const parents = graph[edge.target.id].filter((parent) => parent !== edge.source.id);
        const remainingOutputs = { ...outputs[edge.target.id] };
        delete remainingOutputs[edge.source.id];
        this.state.saving = true;
        try {
            await this.ensureTracking(rule);
            await this.executeHelper("Configurar conexiones visuales", rule, {
                visual_node_id: edge.target.id, visual_parents: parents, visual_parent_outputs: remainingOutputs,
                visual_node_disconnected: parents.length === 0,
            });
            await this.refresh();
        } finally {
            this.state.saving = false;
        }
    }

    confirmDelete(rule) {
        this.dialog.add(ConfirmationDialog, {
            title: _t("Eliminar automatización"),
            body: _t('¿Quieres eliminar la regla «%s» y sus acciones? Esta operación es permanente.', rule.name),
            confirmLabel: _t("Eliminar regla"),
            confirmClass: "btn-danger",
            cancelLabel: _t("Cancelar"),
            cancel: () => {},
            confirm: async () => {
                await this.orm.unlink("base.automation", [rule.id]);
                await this.refresh();
                this.notification.add(_t("Automatización eliminada."), { type: "success" });
            },
        });
    }

    confirmDeleteStep(rule, step) {
        this.dialog.add(ConfirmationDialog, {
            title: _t("Eliminar paso"),
            body: _t("¿Quieres eliminar «%s» del workflow? La acción se borrará de forma permanente.", step.name),
            confirmLabel: _t("Eliminar paso"),
            confirmClass: "btn-danger",
            cancelLabel: _t("Cancelar"),
            cancel: () => {},
            confirm: async () => {
                await this.executeHelper("Eliminar paso visual", rule, { visual_node_id: step.id });
                await this.refresh();
                this.notification.add(_t("Paso eliminado."), { type: "success" });
            },
        });
    }

    async reconnectStep(attachId) {
        const rule = this.state.selected;
        const ids = [...this.state.actions.map(({ id }) => id), attachId];
        this.state.saving = true;
        try {
            if (rule.x_visual_tracking) {
                await this.executeHelper("Configurar historial visual", rule, {
                    visual_step_order: ids, visual_attach_id: attachId,
                });
            } else {
                const commands = [[4, attachId, 0], ...ids.map((id, index) => [
                    1, id, { sequence: (index + 1) * 10, ...(id === attachId && { x_visual_detached_rule_id: false }) },
                ])];
                await this.orm.write("base.automation", [rule.id], { action_server_ids: commands });
            }
            await this.refresh();
        } finally {
            this.state.saving = false;
        }
    }
}

registry.category("actions").add("visual_automation.editor", AutomationEditor);
