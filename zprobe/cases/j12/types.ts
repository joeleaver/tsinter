export interface FieldDef { key: string; label: string; type: "text" | "password" | "checkbox"; required?: boolean; defaultValue?: string | boolean }
export interface MethodDef {
  key: string; label?: string; auth: "oauth" | "api_key" | "none"; ownershipModes: ("customer" | "platform_shared")[];
  defaults?: { serverUrl?: string; discoveryUrl?: string | null; toolArgumentDefaults?: Record<string, unknown> };
  keyPlacement?: { location: "header" | "query"; name: string; prefix?: string | null };
  credentialFields?: FieldDef[]; tenantFields?: FieldDef[];
}
export interface AppDef { schemaVersion: 1; slug: string; name: string; categories: string[]; featured?: boolean;
  branding: { logoUrl: string; darkLogoUrl?: string }; methods: MethodDef[] }
