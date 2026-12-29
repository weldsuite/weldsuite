//! The permissions a query kind needs (`permissions.ts`). `sessions` shows
//! what visitors did and saw, so it also needs `panel_recordings:read`;
//! `events` names people and shows everything their events carry, and `bots`
//! lists visitors, so they also need `panel_people:read`.

use crate::schemas::PanelQueryKind;

/// `requiredPanelPermissions`.
pub fn required_panel_permissions(kind: PanelQueryKind) -> &'static [&'static str] {
    match kind {
        PanelQueryKind::Sessions => &["panel_reports:read", "panel_recordings:read"],
        PanelQueryKind::Events | PanelQueryKind::Bots => {
            &["panel_reports:read", "panel_people:read"]
        }
        _ => &["panel_reports:read"],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_for_people_access_for_the_event_explorer() {
        assert_eq!(
            required_panel_permissions(PanelQueryKind::Events),
            ["panel_reports:read", "panel_people:read"]
        );
    }

    #[test]
    fn asks_for_recordings_access_only_for_the_recordings_list() {
        assert_eq!(
            required_panel_permissions(PanelQueryKind::Sessions),
            ["panel_reports:read", "panel_recordings:read"]
        );
        assert_eq!(
            required_panel_permissions(PanelQueryKind::Heatmap),
            ["panel_reports:read"]
        );
        assert_eq!(
            required_panel_permissions(PanelQueryKind::Funnel),
            ["panel_reports:read"]
        );
    }
}
