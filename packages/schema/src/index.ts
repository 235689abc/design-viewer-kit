export type ServiceOps = {
  port?: string;
  health?: string;
  deploy?: string;
};

export type Service = {
  id: string;
  name_en: string;
  name_zh: string;
  name?: string;
  system_id?: string;
  owner?: string;
  source_ref?: string;
  ops?: ServiceOps;
};

/**
 * 人工立案的发现(如质量督查 QC-NN 引用)。severity 语义:
 * red=阻断 / yellow=欠账 / green=达标存照 / info=中性说明。
 * status 为立案三态:filed=已立案未复核 / confirmed=复核已证实 / refuted=复核已推翻;
 * 缺省视为 filed(与老清单零迁移兼容)。
 */
export type Issue = {
  ref: string;
  severity: 'red' | 'yellow' | 'green' | 'info';
  status?: 'filed' | 'confirmed' | 'refuted';
  note?: string;
  href?: string;
};

export type LinkageState = 'done' | 'partial' | 'missing' | 'na';

export type FeatureLinkage = {
  frontend?: LinkageState;
  backend?: LinkageState;
  database?: LinkageState;
  admin?: LinkageState;
};

/**
 * 可选的功能盘点条目:把「产品功能」映射到承载它的 flows、入口与四端联调状态。
 * 仅透传展示用,不参与 CRUD 投影。
 */
export type Feature = {
  id: string;
  name_en: string;
  name_zh: string;
  group?: string;
  group_en?: string;
  summary_zh?: string;
  summary_en?: string;
  status?: string;
  entry_ui?: string[];
  entry_admin?: string[];
  linkage?: FeatureLinkage;
  flows?: string[];
  notes?: string;
  issues?: Issue[];
};

export type Table = {
  name: string;
  state: string;
  owner_service: string;
  introduced_in: string;
  alias_of?: string;
  kind?: string;
  label_en?: string;
  label_zh?: string;
  notes?: string;
  source_ref?: string;
  columns?: Array<Record<string, unknown>>;
  issues?: Issue[];
};

export type FlowWrite = {
  table: string;
  op: string;
};

export type Flow = {
  id: string;
  name_en: string;
  name_zh: string;
  owner_service: string;
  doc_path: string;
  introduced_in: string;
  reads: string[];
  writes: FlowWrite[];
  events_appended: string[];
  idempotency_key: string;
  actors?: Array<string | Record<string, unknown>>;
  outbox?: Record<string, unknown>;
  event_table?: string;
  outbox_table?: string;
  finality?: string;
  kind?: string;
  notes?: string;
  source_ref?: string;
  deprecated?: boolean;
  replaced_by?: string;
  aliases?: string[];
  issues?: Issue[];
};

export type CrudEdge = {
  flow_id: string;
  table: string;
  ops: string;
};

export type DesignIndex = {
  meta: {
    project: string;
    generated_at: string;
    source_flows_json: string;
    source_generated_dir: string;
    schema_version?: string;
    source_revision?: string;
    policy?: {
      event_table?: string;
      outbox_table?: string;
      processed_events_table?: string;
      audit_schemas?: string[];
      allow_multi_writer_tables?: string[];
      runtime_paths?: {
        events?: string;
        outbox?: string;
        flow_recent?: string;
      };
    };
  };
  services: Service[];
  tables: Table[];
  flows: Flow[];
  features?: Feature[];
  crudEdges: CrudEdge[];
  diagrams: {
    l0_mermaid: string;
    flow_mermaid: Record<string, string>;
  };
};
