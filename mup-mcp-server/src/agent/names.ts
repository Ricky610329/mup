// Names of the tools the host itself provides (besides open_panel and the per-panel function tools).
// Kept in their own module so tools.ts and authoring.ts can share them without an import cycle.

export const GUIDE_TOOL = "get_panel_authoring_guide";
export const CREATE_PANEL_TOOL = "create_panel";
export const READ_SOURCE_TOOL = "read_panel_source";

export const AUTHORING_TOOL_NAMES: readonly string[] = [GUIDE_TOOL, CREATE_PANEL_TOOL, READ_SOURCE_TOOL];
