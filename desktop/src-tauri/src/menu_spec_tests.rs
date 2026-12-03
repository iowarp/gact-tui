use super::*;

/// The cross-language single source of truth for menu action ids lives in
/// `web/src/tauri/menu-actions.json`. We embed it at compile time so the Rust
/// MENU_SPEC is validated against the very same file the web dispatcher reads
/// — neither side can drift without failing a test on one of the two ends.
const MENU_ACTIONS_JSON: &str = include_str!("../../../web/src/tauri/menu-actions.json");

#[derive(serde::Deserialize)]
struct MenuActionsSpec {
    actions: Vec<String>,
    menus: Vec<JsonMenu>,
}

/// One submenu of the in-app menu on Windows and Linux (`app-menu.tsx`).
#[derive(serde::Deserialize)]
struct JsonMenu {
    title: String,
    items: Vec<String>,
}

/// The ids the JS product-action bus (`dispatchMenuAction`/`useMenuAction`)
/// recognizes, parsed from the shared `menu-actions.json` contract. This set
/// is a SUPERSET of what the native macOS menu bridges: the in-app menu in
/// `app-menu.tsx` dispatches some of these ids directly (e.g.
/// `open-settings`), on Windows and Linux, where no native menu exists.
fn expected_actions() -> Vec<String> {
    serde_json::from_str::<MenuActionsSpec>(MENU_ACTIONS_JSON)
        .expect("menu-actions.json must be valid JSON with an `actions` array")
        .actions
}

fn all_action_ids() -> Vec<&'static str> {
    MENU_SPEC.iter().flat_map(|s| action_ids(s.items)).collect()
}

/// Action ids handled entirely natively in Rust and never dispatched to the
/// JS `clio:menu` bridge — see `handle_menu_event`. Deliberately absent from
/// `menu-actions.json`, which is specifically the JS dispatcher's contract.
const NATIVE_ONLY_ACTION_IDS: &[&str] = &["quit"];

/// [`all_action_ids`] filtered down to the ids actually bridged to JS, for
/// comparison against the shared `menu-actions.json` contract.
fn bridged_action_ids() -> Vec<&'static str> {
    all_action_ids()
        .into_iter()
        .filter(|id| !NATIVE_ONLY_ACTION_IDS.contains(id))
        .collect()
}

/// Table-driven: every actionable, JS-bridged item id maps to its own
/// action-id, and every one of them is a real entry in the shared
/// `menu-actions.json` contract — a native menu event the JS dispatcher
/// would reject as unknown (see `useNativeMenuBridge`'s `knownActions`
/// guard) is a bug. `menu-actions.json` may list MORE ids than the native
/// menu bridges (see `expected_actions`), so this is a subset check, not an
/// exact-equality one.
#[test]
fn action_map_covers_every_actionable_item() {
    let expected = expected_actions();
    for id in &expected {
        // Not every JSON id has to resolve — only the ones MENU_SPEC
        // actually declares. The reverse direction (below) is what matters:
        // every id MENU_SPEC bridges must be one JSON already knows.
        if let Some(resolved) = action_for_id(id) {
            assert_eq!(
                resolved,
                id.as_str(),
                "actionable id {id:?} must map to itself"
            );
        }
    }

    let expected_refs: Vec<&str> = expected.iter().map(String::as_str).collect();
    for bridged in bridged_action_ids() {
        assert!(
            expected_refs.contains(&bridged),
            "MENU_SPEC bridges {bridged:?} to JS, but it is missing from menu-actions.json \
             — the JS dispatcher would silently drop a real native menu event"
        );
    }
}

/// Quit resolves to an action (unlike predefined/unknown ids below) but is
/// handled entirely natively via `request_quit`, so it must stay out of the
/// JS-bridged `menu-actions.json` contract.
#[test]
fn quit_is_a_native_only_action_not_bridged_to_js() {
    assert_eq!(action_for_id("quit"), Some("quit"));
    assert!(
        all_action_ids().contains(&"quit"),
        "quit must be a real Item::Action in MENU_SPEC"
    );
    assert!(
        !expected_actions().iter().any(|id| id == "quit"),
        "quit must stay out of menu-actions.json: request_quit handles it natively, \
         it is never dispatched to the JS clio:menu bridge"
    );
}

/// Predefined and unknown ids must not map to an action.
#[test]
fn predefined_and_unknown_ids_have_no_action() {
    for id in [
        "undo",
        "redo",
        "cut",
        "copy",
        "paste",
        "select-all",
        "hide",
        "hide-others",
        "show-all",
        "minimize",
        "maximize",
        "fullscreen",
        "close-window",
        "bring-all-to-front",
        "show", // tray item id from lib.rs
        "totally-bogus",
        "",
    ] {
        assert_eq!(
            action_for_id(id),
            None,
            "id {id:?} must not resolve to an action"
        );
    }
}

/// The native macOS bar is the full menu structure: the application menu,
/// File, Edit, View, Go, Machine, Window and Help, in that order, with the
/// documented per-submenu item counts. The in-app menu on Windows and Linux
/// uses the same grouping (`app-menu.tsx`).
#[test]
fn spec_has_the_full_menu_bar_with_expected_item_counts() {
    let titles: Vec<&str> = MENU_SPEC.iter().map(|s| s.title).collect();
    assert_eq!(
        titles,
        vec![
            "App",
            "File",
            "Edit",
            "View",
            "Go",
            "Machine",
            WINDOW_MENU_TITLE,
            HELP_MENU_TITLE
        ]
    );

    let expected_counts = [
        ("App", 9),    // about, sep, settings, sep, hide, hide-others, show-all, sep, quit
        ("File", 4),   // new conversation, new workspace, sep, close window
        ("Edit", 7),   // undo, redo, sep, cut, copy, paste, select-all
        ("View", 11), // left bar, workbench, rail, sep, reload, sep, zoom x3, sep, full screen
        ("Go", 5),    // back, forward, sep, search, compute
        ("Machine", 4), // switch machine, connect a machine, sep, infrastructure
        ("Window", 4), // minimize, zoom, sep, bring all to front
        ("Help", 5),  // documentation, keyboard shortcuts, report a problem, sep, updates
    ];
    assert_eq!(MENU_SPEC.len(), expected_counts.len());
    for (spec, (title, count)) in MENU_SPEC.iter().zip(expected_counts) {
        assert_eq!(spec.title, title);
        assert_eq!(spec.items.len(), count, "{title} submenu item count");
    }
}

/// Each product submenu bridges exactly its documented actions, in order.
#[test]
fn product_submenus_bridge_their_actions_in_order() {
    let ids = |title: &str| -> Vec<&'static str> {
        action_ids(
            MENU_SPEC
                .iter()
                .find(|s| s.title == title)
                .unwrap_or_else(|| panic!("missing {title} submenu"))
                .items,
        )
    };
    assert_eq!(ids("File"), vec!["new-session", "new-workspace"]);
    assert_eq!(
        ids("View"),
        vec![
            "toggle-left-bar",
            "toggle-workbench",
            "toggle-rail",
            "reload",
            "zoom-reset",
            "zoom-in",
            "zoom-out"
        ]
    );
    assert_eq!(
        ids("Go"),
        vec!["go-back", "go-forward", "search", "open-compute"]
    );
    assert_eq!(
        ids("Machine"),
        vec!["switch-machine", "connect-machine", "open-infrastructure"]
    );
    assert_eq!(
        ids(HELP_MENU_TITLE),
        vec![
            "help-docs",
            "keyboard-shortcuts",
            "report-problem",
            "check-updates"
        ]
    );
}

/// The in-app menu on Windows and Linux (`menu-actions.json`'s `menus`) has the
/// same submenus, in the same order, as the native bar after its application
/// menu, and lists every bridged action of each one in the same order. It may
/// add items the native bar keeps elsewhere: Settings (in the application menu
/// on a Mac) and the window items predefined there.
#[test]
fn in_app_menu_matches_the_native_bar() {
    let spec: MenuActionsSpec =
        serde_json::from_str(MENU_ACTIONS_JSON).expect("menu-actions.json must parse");
    let native: Vec<&str> = MENU_SPEC.iter().skip(1).map(|s| s.title).collect();
    let in_app: Vec<&str> = spec.menus.iter().map(|m| m.title.as_str()).collect();
    assert_eq!(in_app, native);
    for menu in &spec.menus {
        for id in &menu.items {
            assert!(
                id == "-" || spec.actions.contains(id) || id.starts_with("edit-") || id.starts_with("window-"),
                "{}: {id} is not a known action",
                menu.title
            );
        }
        let native_ids = action_ids(
            MENU_SPEC
                .iter()
                .find(|s| s.title == menu.title)
                .unwrap()
                .items,
        );
        let listed: Vec<&str> = menu
            .items
            .iter()
            .map(String::as_str)
            .filter(|id| native_ids.contains(id))
            .collect();
        assert_eq!(listed, native_ids, "{} lists the native actions in order", menu.title);
    }
}

/// Every accelerator uses the cross-platform Cmd modifier and a key name the
/// menu's accelerator parser accepts. The menu only builds on macOS, so a
/// malformed string would otherwise fail first on a Mac at startup.
#[test]
fn accelerators_are_cmd_chords_with_known_keys() {
    for item in MENU_SPEC.iter().flat_map(|s| s.items.iter()) {
        let Item::Action {
            id,
            accel: Some(accel),
            ..
        } = item
        else {
            continue;
        };
        let mut parts = accel.split('+').collect::<Vec<_>>();
        let key = parts.pop().unwrap_or_default();
        assert_eq!(parts.first(), Some(&"CmdOrCtrl"), "{id:?}: {accel}");
        assert!(
            parts[1..].iter().all(|m| *m == "Shift" || *m == "Alt"),
            "{id:?}: unexpected modifier in {accel}"
        );
        let single = key.len() == 1 && key.chars().all(|c| c.is_ascii_alphanumeric());
        assert!(
            single || matches!(key, "Comma" | "=" | "-" | "/" | "." | "[" | "]"),
            "{id:?}: unknown accelerator key {key:?}"
        );
    }
}
/// Edit is entirely predefined (native clipboard/undo), and Quit lives in
/// the application menu as a native-only action (not `Item::Predefined` —
/// see `Predefined`'s doc comment for why).
#[test]
fn edit_is_all_predefined_and_quit_is_a_native_action() {
    let edit = MENU_SPEC.iter().find(|s| s.title == "Edit").unwrap();
    assert!(
        edit.items
            .iter()
            .all(|i| matches!(i, Item::Predefined(_) | Item::Separator)),
        "every Edit item must be predefined (or a separator)"
    );
    assert!(
        !edit.items.iter().any(|i| matches!(i, Item::Action { .. })),
        "Edit must not contain any actionable items"
    );

    let app_menu = MENU_SPEC.iter().find(|s| s.title == "App").unwrap();
    assert!(
        app_menu
            .items
            .iter()
            .any(|i| matches!(i, Item::Action { id, .. } if *id == "quit")),
        "the application menu must contain the native quit action"
    );
}

/// The application menu is, in order: About, a separator, Settings, a
/// separator, the Hide/Hide-Others/Show-All group, a separator, then Quit —
/// the standard macOS application-menu shape.
#[test]
fn app_menu_is_about_settings_hide_group_then_quit_in_order() {
    let app_menu = MENU_SPEC.iter().find(|s| s.title == "App").unwrap();
    assert!(matches!(
        app_menu.items[0],
        Item::Action { id: "about", .. }
    ));
    assert!(matches!(app_menu.items[1], Item::Separator));
    assert!(matches!(
        app_menu.items[2],
        Item::Action {
            id: "open-settings",
            ..
        }
    ));
    assert!(matches!(app_menu.items[3], Item::Separator));
    assert!(matches!(
        app_menu.items[4],
        Item::Predefined(Predefined::Hide)
    ));
    assert!(matches!(
        app_menu.items[5],
        Item::Predefined(Predefined::HideOthers)
    ));
    assert!(matches!(
        app_menu.items[6],
        Item::Predefined(Predefined::ShowAll)
    ));
    assert!(matches!(app_menu.items[7], Item::Separator));
    assert!(matches!(app_menu.items[8], Item::Action { id: "quit", .. }));
    assert_eq!(
        app_menu.items.len(),
        9,
        "no items beyond the documented shape"
    );
}

/// Accelerators match the documented contract for the items that have one.
#[test]
fn accelerators_match_contract() {
    // The macOS chords of the shared shortcut catalog (catalog.ts).
    let want: &[(&str, &str)] = &[
        ("open-settings", "CmdOrCtrl+Comma"),
        ("quit", "CmdOrCtrl+Q"),
        ("new-session", "CmdOrCtrl+N"),
        ("search", "CmdOrCtrl+K"),
        ("toggle-left-bar", "CmdOrCtrl+B"),
        ("toggle-workbench", "CmdOrCtrl+Shift+B"),
        ("reload", "CmdOrCtrl+R"),
        ("zoom-reset", "CmdOrCtrl+0"),
        ("zoom-in", "CmdOrCtrl+="),
        ("zoom-out", "CmdOrCtrl+-"),
        ("open-infrastructure", "CmdOrCtrl+Shift+Comma"),
        ("toggle-rail", "CmdOrCtrl+Shift+."),
        ("go-back", "CmdOrCtrl+["),
        ("go-forward", "CmdOrCtrl+]"),
        ("keyboard-shortcuts", "CmdOrCtrl+/"),
    ];
    for (id, accel) in want {
        let found = MENU_SPEC
            .iter()
            .flat_map(|s| s.items.iter())
            .find_map(|i| match i {
                Item::Action {
                    id: aid, accel: a, ..
                } if aid == id => Some(*a),
                _ => None,
            })
            .unwrap_or_else(|| panic!("missing actionable item {id:?}"));
        assert_eq!(found, Some(*accel), "accelerator for {id:?}");
    }
}

/// `about` deliberately has no accelerator — matching every native macOS
/// app menu, where About is never bound to a key combination.
#[test]
fn about_has_no_accelerator() {
    let found = MENU_SPEC
        .iter()
        .flat_map(|s| s.items.iter())
        .find_map(|i| match i {
            Item::Action {
                id: "about", accel, ..
            } => Some(*accel),
            _ => None,
        })
        .expect("about must be a real actionable item");
    assert_eq!(found, None);
}

/// No duplicate action ids across the whole menu.
#[test]
fn action_ids_are_unique() {
    let ids = all_action_ids();
    let mut sorted = ids.clone();
    sorted.sort_unstable();
    sorted.dedup();
    assert_eq!(sorted.len(), ids.len(), "duplicate action id in MENU_SPEC");
}

/// Window keeps the standard macOS window items (Cmd+M, Zoom, the window
/// list), File closes the window with Cmd+W and View enters full screen with
/// Ctrl+Cmd+F, all through native predefined items. Help opens the same
/// documentation and shortcut sheet as the title bar.
#[test]
fn window_items_are_native_and_help_opens_documentation() {
    let predefined_in = |title: &str| -> Vec<Predefined> {
        MENU_SPEC
            .iter()
            .find(|s| s.title == title)
            .unwrap()
            .items
            .iter()
            .filter_map(|i| match i {
                Item::Predefined(kind) => Some(*kind),
                _ => None,
            })
            .collect()
    };
    let window = MENU_SPEC
        .iter()
        .find(|s| s.title == WINDOW_MENU_TITLE)
        .unwrap();
    assert!(
        !window
            .items
            .iter()
            .any(|i| matches!(i, Item::Action { .. })),
        "Window must not bridge anything to JS"
    );
    assert_eq!(
        predefined_in(WINDOW_MENU_TITLE),
        vec![
            Predefined::Minimize,
            Predefined::Maximize,
            Predefined::BringAllToFront,
        ]
    );
    assert_eq!(predefined_in("File"), vec![Predefined::CloseWindow]);
    assert_eq!(predefined_in("View"), vec![Predefined::Fullscreen]);

    let help = MENU_SPEC
        .iter()
        .find(|s| s.title == HELP_MENU_TITLE)
        .unwrap();
    assert!(matches!(
        help.items[0],
        Item::Action {
            id: "help-docs",
            accel: None,
            ..
        }
    ));
    assert_eq!(action_for_id("help-docs"), Some("help-docs"));
}
