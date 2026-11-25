from odoo import _, models
from odoo.exceptions import UserError


class BaseAutomation(models.Model):
    _inherit = "base.automation"

    def visual_reorder_actions(self, action_ids):
        self.ensure_one()
        self.check_access("write")
        actions = self.action_server_ids
        if len(action_ids) != len(actions) or set(action_ids) != set(actions.ids):
            raise UserError(_("La regla cambió. Actualiza el flujo antes de ordenar."))
        for sequence, action_id in enumerate(action_ids, start=1):
            actions.browse(action_id).sequence = sequence * 10
