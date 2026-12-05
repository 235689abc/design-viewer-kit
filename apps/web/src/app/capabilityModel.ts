import type { Feature, FeatureLinkage, LinkageState } from '@design-viewer/schema';
import { collectFindings, type FindingsSummary } from './findings';
import { buildProjectIndexes, hasWriteOps } from './indexes';
import type { Locale } from './i18n';
import type { FlowRecord, ProjectData, ServiceRecord, TableRecord } from './useProjectData';

export type CapabilityTableTouch = {
  table: string;
  label: string;
  ops: string;
  isWrite: boolean;
  ownerService: string;
  state: string;
};

export type CapabilityNode = {
  id: string;
  name_zh: string;
  name_en: string;
  group_zh: string;
  group_en: string;
  summary_zh: string;
  summary_en: string;
  status: string;
  derived: boolean;
  entry_ui: string[];
  entry_admin: string[];
  linkage: Required<FeatureLinkage>;
  flowIds: string[];
  flows: FlowRecord[];
  serviceIds: string[];
  tables: CapabilityTableTouch[];
  writeTableCount: number;
  readTableCount: number;
  findings: FindingsSummary;
  notes?: string;
  issues: NonNullable<Feature['issues']>;
};

export type ServiceOverviewNode = {
  service: ServiceRecord;
  isExternal: boolean;
  ownedTables: TableRecord[];
  ownedFlows: FlowRecord[];
  capabilityIds: string[];
  touchedTables: Array<{ table: string; ops: string; isWrite: boolean }>;
};

export type TableOverviewNode = {
  table: TableRecord;
  canonicalName: string;
  capabilityIds: string[];
  writerServices: string[];
  readerServices: string[];
  flowIds: string[];
  writeFlowCount: number;
  readFlowCount: number;
};

export type FeatureToServiceEdge = {
  id: string;
  featureId: string;
  serviceId: string;
  flowIds: string[];
  hasWrite: boolean;
};

export type ServiceToTableEdge = {
  id: string;
  serviceId: string;
  table: string;
  ops: string;
  isWrite: boolean;
  flowIds: string[];
};

export type CapabilityGraph = {
  hasExplicitFeatures: boolean;
  capabilities: CapabilityNode[];
  groups: Array<{ key: string; label_zh: string; label_en: string; count: number }>;
  services: ServiceOverviewNode[];
  tables: TableOverviewNode[];
  featureToServiceEdges: FeatureToServiceEdge[];
  serviceToTableEdges: ServiceToTableEdge[];
  uncoveredFlowIds: string[];
};

const EMPTY_FINDINGS: FindingsSummary = { red: 0, yellow: 0, green: 0, info: 0, total: 0 };
const OP_ORDER = ['C', 'R', 'U', 'D'] as const;

function mergeOps(current: string, incoming: string): string {
  const set = new Set<string>();
  for (const ch of `${current}${incoming}`.toUpperCase()) {
    if (ch === 'C' || ch === 'R' || ch === 'U' || ch === 'D') {
      set.add(ch);
    }
  }
  return OP_ORDER.filter((op) => set.has(op)).join('');
}

function normalizeLinkage(raw: FeatureLinkage | undefined, flows: FlowRecord[], tables: CapabilityTableTouch[]): Required<FeatureLinkage> {
  const inferDb = (): LinkageState => {
    if (tables.length === 0) return 'na';
    const planned = tables.filter((t) => t.state === 'planned').length;
    if (planned === 0) return 'done';
    return planned === tables.length ? 'missing' : 'partial';
  };
  const inferBe = (): LinkageState => (flows.length > 0 ? 'done' : 'missing');
  return {
    frontend: raw?.frontend ?? 'done',
    backend: raw?.backend ?? inferBe(),
    database: raw?.database ?? inferDb(),
    admin: raw?.admin ?? 'na',
  };
}

function isExternalService(service: ServiceRecord): boolean {
  return /^external/i.test((service.system_id ?? '').trim());
}

export function buildCapabilityGraph(data: ProjectData | null, locale: Locale = 'zh'): CapabilityGraph {
  if (!data) {
    return {
      hasExplicitFeatures: false,
      capabilities: [],
      groups: [],
      services: [],
      tables: [],
      featureToServiceEdges: [],
      serviceToTableEdges: [],
      uncoveredFlowIds: [],
    };
  }

  const indexes = buildProjectIndexes(data);
  const allFindings = collectFindings(data, locale);
  const findingsByFlow = new Map<string, FindingsSummary>();
  for (const f of allFindings) {
    if (!f.flowId) continue;
    const prev = findingsByFlow.get(f.flowId) ?? { ...EMPTY_FINDINGS };
    prev[f.severity] += 1;
    prev.total += 1;
    findingsByFlow.set(f.flowId, prev);
  }

  const serviceById = new Map<string, ServiceRecord>();
  for (const svc of data.services) {
    serviceById.set(svc.id, svc);
  }

  const tableByCanonical = new Map<string, TableRecord>();
  for (const tbl of data.tables) {
    if (!tbl.alias_of) {
      tableByCanonical.set(tbl.name, tbl);
    }
  }

  const explicitFeatures = data.features ?? [];
  const hasExplicitFeatures = explicitFeatures.length > 0;

  // Fallback: when a manifest doesn't declare features[], derive capability cards per owning service
  const sourceFeatures: Array<Feature & { _derived?: boolean }> = hasExplicitFeatures
    ? explicitFeatures
    : (() => {
        const flowsByOwner = new Map<string, FlowRecord[]>();
        for (const flow of data.flows) {
          const owner = flow.owner_service || 'unassigned';
          const list = flowsByOwner.get(owner) ?? [];
          list.push(flow);
          flowsByOwner.set(owner, list);
        }
        return Array.from(flowsByOwner.entries()).map(([ownerId, ownedFlows], idx) => {
          const svc = serviceById.get(ownerId);
          return {
            id: `CAP-${String(idx + 1).padStart(2, '0')}`,
            name_zh: svc?.name_zh || ownerId,
            name_en: svc?.name_en || ownerId,
            group: svc?.system_id || '核心服务能力',
            group_en: svc?.system_id || 'Core Services',
            summary_zh: ownedFlows.map((fl) => fl.name_zh || fl.id).join(' · '),
            summary_en: ownedFlows.map((fl) => fl.name_en || fl.id).join(' · '),
            status: 'existing',
            flows: ownedFlows.map((fl) => fl.id),
            _derived: true,
          };
        });
      })();

  const referencedFlowIds = new Set<string>();
  const capabilities: CapabilityNode[] = [];
  const f2sMap = new Map<string, FeatureToServiceEdge>();

  for (const rawFeat of sourceFeatures) {
    const flowIds = (rawFeat.flows ?? []).filter((id) => indexes.flowById.has(id));
    for (const id of flowIds) referencedFlowIds.add(id);
    const flows = flowIds.map((id) => indexes.flowById.get(id)!).filter(Boolean);

    const svcSet = new Set<string>();
    const tableOpsMap = new Map<string, string>();
    const findings: FindingsSummary = { ...EMPTY_FINDINGS };

    for (const issue of rawFeat.issues ?? []) {
      findings[issue.severity] += 1;
      findings.total += 1;
    }

    for (const flow of flows) {
      if (flow.owner_service && serviceById.has(flow.owner_service)) {
        svcSet.add(flow.owner_service);
      }
      for (const actor of flow.actors ?? []) {
        const actorId = typeof actor === 'string' ? actor : String(actor.id ?? actor.service ?? '');
        if (actorId && serviceById.has(actorId)) {
          svcSet.add(actorId);
        }
      }
      const flFindings = findingsByFlow.get(flow.id);
      if (flFindings) {
        findings.red += flFindings.red;
        findings.yellow += flFindings.yellow;
        findings.green += flFindings.green;
        findings.info += flFindings.info;
        findings.total += flFindings.total;
      }

      const flowEdges = indexes.edgesByFlow.get(flow.id);
      let flowHasWrite = false;
      if (flowEdges) {
        for (const [tblName, ops] of flowEdges.entries()) {
          const canon = indexes.canonicalTableName(tblName);
          tableOpsMap.set(canon, mergeOps(tableOpsMap.get(canon) ?? '', ops));
          if (hasWriteOps(ops)) {
            flowHasWrite = true;
          }
        }
      }

      const targetServices = new Set<string>();
      if (flow.owner_service && serviceById.has(flow.owner_service)) {
        targetServices.add(flow.owner_service);
      }
      for (const actor of flow.actors ?? []) {
        const actorId = typeof actor === 'string' ? actor : String(actor.id ?? actor.service ?? '');
        if (actorId && serviceById.has(actorId)) {
          targetServices.add(actorId);
        }
      }
      for (const sid of targetServices) {
        const key = `${rawFeat.id}::${sid}`;
        const existing = f2sMap.get(key);
        if (existing) {
          if (!existing.flowIds.includes(flow.id)) existing.flowIds.push(flow.id);
          existing.hasWrite = existing.hasWrite || flowHasWrite;
        } else {
          f2sMap.set(key, {
            id: key,
            featureId: rawFeat.id,
            serviceId: sid,
            flowIds: [flow.id],
            hasWrite: flowHasWrite,
          });
        }
      }
    }

    const tables: CapabilityTableTouch[] = Array.from(tableOpsMap.entries())
      .map(([canon, ops]) => {
        const tbl = tableByCanonical.get(canon);
        return {
          table: canon,
          label: (locale === 'zh' ? tbl?.label_zh : tbl?.label_en) || tbl?.label_zh || tbl?.label_en || '',
          ops,
          isWrite: hasWriteOps(ops),
          ownerService: tbl?.owner_service ?? '',
          state: tbl?.state ?? 'existing',
        };
      })
      .sort((a, b) => Number(b.isWrite) - Number(a.isWrite) || a.table.localeCompare(b.table));

    const writeTableCount = tables.filter((t) => t.isWrite).length;
    const readTableCount = tables.length - writeTableCount;

    const groupZh = (rawFeat.group ?? '').trim() || '核心功能';
    const groupEn = (rawFeat.group_en ?? '').trim() || groupZh;
    const summaryZh =
      (rawFeat.summary_zh ?? '').trim() ||
      (rawFeat.notes ?? '').trim() ||
      flows.map((f) => f.name_zh || f.id).join(' / ');
    const summaryEn =
      (rawFeat.summary_en ?? '').trim() ||
      (rawFeat.notes ?? '').trim() ||
      flows.map((f) => f.name_en || f.id).join(' / ');

    capabilities.push({
      id: rawFeat.id,
      name_zh: rawFeat.name_zh || rawFeat.name_en || rawFeat.id,
      name_en: rawFeat.name_en || rawFeat.name_zh || rawFeat.id,
      group_zh: groupZh,
      group_en: groupEn,
      summary_zh: summaryZh,
      summary_en: summaryEn,
      status: rawFeat.status || 'existing',
      derived: Boolean(rawFeat._derived),
      entry_ui: rawFeat.entry_ui ?? [],
      entry_admin: rawFeat.entry_admin ?? [],
      linkage: normalizeLinkage(rawFeat.linkage, flows, tables),
      flowIds,
      flows,
      serviceIds: Array.from(svcSet),
      tables,
      writeTableCount,
      readTableCount,
      findings,
      notes: rawFeat.notes,
      issues: rawFeat.issues ?? [],
    });
  }

  // Group counts
  const groupOrder: string[] = [];
  const groupMeta = new Map<string, { label_zh: string; label_en: string; count: number }>();
  for (const cap of capabilities) {
    const key = cap.group_zh;
    const prev = groupMeta.get(key);
    if (prev) {
      prev.count += 1;
    } else {
      groupOrder.push(key);
      groupMeta.set(key, { label_zh: cap.group_zh, label_en: cap.group_en, count: 1 });
    }
  }
  const groups = groupOrder.map((key) => ({ key, ...groupMeta.get(key)! }));

  // Build Service -> Table edges from CRUD edges + flow owner_service
  const s2tMap = new Map<string, ServiceToTableEdge>();
  const capIdsByTable = new Map<string, Set<string>>();
  const capIdsByService = new Map<string, Set<string>>();
  for (const cap of capabilities) {
    for (const sid of cap.serviceIds) {
      const set = capIdsByService.get(sid) ?? new Set<string>();
      set.add(cap.id);
      capIdsByService.set(sid, set);
    }
    for (const t of cap.tables) {
      const set = capIdsByTable.get(t.table) ?? new Set<string>();
      set.add(cap.id);
      capIdsByTable.set(t.table, set);
    }
  }

  for (const edge of data.crudEdges) {
    const flow = indexes.flowById.get(edge.flow_id);
    if (!flow || !flow.owner_service) continue;
    const canon = indexes.canonicalTableName(edge.table);
    const key = `${flow.owner_service}::${canon}`;
    const existing = s2tMap.get(key);
    if (existing) {
      existing.ops = mergeOps(existing.ops, edge.ops);
      existing.isWrite = hasWriteOps(existing.ops);
      if (!existing.flowIds.includes(flow.id)) existing.flowIds.push(flow.id);
    } else {
      s2tMap.set(key, {
        id: key,
        serviceId: flow.owner_service,
        table: canon,
        ops: mergeOps('', edge.ops),
        isWrite: hasWriteOps(edge.ops),
        flowIds: [flow.id],
      });
    }
  }

  // Also ensure every table owned by a service has at least an ownership link if no flow touches it yet
  for (const tbl of tableByCanonical.values()) {
    if (tbl.owner_service && serviceById.has(tbl.owner_service)) {
      const key = `${tbl.owner_service}::${tbl.name}`;
      if (!s2tMap.has(key)) {
        s2tMap.set(key, {
          id: key,
          serviceId: tbl.owner_service,
          table: tbl.name,
          ops: 'R',
          isWrite: false,
          flowIds: [],
        });
      }
    }
  }

  const serviceToTableEdges = Array.from(s2tMap.values());

  const services: ServiceOverviewNode[] = data.services.map((svc) => {
    const ownedTables = Array.from(tableByCanonical.values()).filter((t) => t.owner_service === svc.id);
    const ownedFlows = data.flows.filter((fl) => fl.owner_service === svc.id);
    const touchedTables = serviceToTableEdges
      .filter((e) => e.serviceId === svc.id)
      .map((e) => ({ table: e.table, ops: e.ops, isWrite: e.isWrite }))
      .sort((a, b) => Number(b.isWrite) - Number(a.isWrite) || a.table.localeCompare(b.table));

    return {
      service: svc,
      isExternal: isExternalService(svc),
      ownedTables,
      ownedFlows,
      capabilityIds: Array.from(capIdsByService.get(svc.id) ?? []),
      touchedTables,
    };
  });

  const tables: TableOverviewNode[] = Array.from(tableByCanonical.values())
    .map((tbl) => {
      const edges = indexes.edgesByTable.get(tbl.name) ?? [];
      const flowIds = new Set<string>();
      const writeFlows = new Set<string>();
      const readFlows = new Set<string>();
      const writers = new Set<string>();
      const readers = new Set<string>();
      for (const edge of edges) {
        flowIds.add(edge.flow_id);
        const owner = indexes.flowById.get(edge.flow_id)?.owner_service;
        if (hasWriteOps(edge.ops)) {
          writeFlows.add(edge.flow_id);
          if (owner) writers.add(owner);
        } else {
          readFlows.add(edge.flow_id);
          if (owner) readers.add(owner);
        }
      }
      return {
        table: tbl,
        canonicalName: tbl.name,
        capabilityIds: Array.from(capIdsByTable.get(tbl.name) ?? []),
        writerServices: Array.from(writers),
        readerServices: Array.from(readers),
        flowIds: Array.from(flowIds),
        writeFlowCount: writeFlows.size,
        readFlowCount: readFlows.size,
      };
    })
    .sort((a, b) => b.writeFlowCount - a.writeFlowCount || b.flowIds.length - a.flowIds.length || a.canonicalName.localeCompare(b.canonicalName));

  const uncoveredFlowIds = data.flows.filter((f) => !referencedFlowIds.has(f.id)).map((f) => f.id);

  return {
    hasExplicitFeatures,
    capabilities,
    groups,
    services,
    tables,
    featureToServiceEdges: Array.from(f2sMap.values()),
    serviceToTableEdges,
    uncoveredFlowIds,
  };
}
