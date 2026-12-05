import { describe, expect, it } from 'vitest';
import { buildCapabilityGraph } from './capabilityModel';
import type { ProjectData } from './useProjectData';

function sampleData(withFeatures: boolean): ProjectData {
  return {
    meta: {
      project: 'demo',
      generated_at: '2026-12-05T00:00:00Z',
      source_flows_json: 'docs/diagrams/flows.json',
      source_generated_dir: 'docs/diagrams/generated',
    },
    services: [
      { id: 'web', name_en: 'Web', name_zh: '前端' },
      { id: 'api', name_en: 'API', name_zh: '后端接口' },
    ],
    tables: [
      {
        name: 'public.orders',
        state: 'existing',
        owner_service: 'api',
        introduced_in: '001.sql',
        label_en: 'Orders',
        label_zh: '订单表',
      },
      {
        name: 'public.audit',
        state: 'planned',
        owner_service: 'api',
        introduced_in: 'TBD',
        label_en: 'Audit',
        label_zh: '审计表',
      },
    ],
    flows: [
      {
        id: 'FLOW-ORDER-1',
        name_en: 'Create Order',
        name_zh: '创建订单',
        owner_service: 'api',
        doc_path: 'docs/order.md',
        introduced_in: '001.sql',
        actors: ['web'],
        reads: ['public.audit'],
        writes: [{ table: 'public.orders', op: 'C' }],
        events_appended: ['OrderCreated'],
        idempotency_key: 'req_id',
      },
    ],
    ...(withFeatures
      ? {
          features: [
            {
              id: 'FEAT-ORDER',
              name_en: 'Order Checkout',
              name_zh: '订单下单',
              group: '交易',
              summary_zh: '提交并落库订单',
              status: 'live',
              entry_ui: ['/checkout'],
              entry_admin: ['#/orders'],
              linkage: { frontend: 'done', backend: 'done', database: 'partial', admin: 'done' },
              flows: ['FLOW-ORDER-1'],
            },
          ],
        }
      : {}),
    crudEdges: [
      { flow_id: 'FLOW-ORDER-1', table: 'public.orders', ops: 'C' },
      { flow_id: 'FLOW-ORDER-1', table: 'public.audit', ops: 'R' },
    ],
    diagrams: { l0_mermaid: '', flow_mermaid: {} },
  };
}

describe('buildCapabilityGraph', () => {
  it('builds explicit capability graph with edges and linkage', () => {
    const graph = buildCapabilityGraph(sampleData(true), 'zh');
    expect(graph.hasExplicitFeatures).toBe(true);
    expect(graph.capabilities).toHaveLength(1);
    expect(graph.capabilities[0].writeTableCount).toBe(1);
    expect(graph.capabilities[0].readTableCount).toBe(1);
    expect(graph.capabilities[0].serviceIds).toContain('api');
    expect(graph.capabilities[0].serviceIds).toContain('web');
    expect(graph.capabilities[0].linkage.database).toBe('partial');
    expect(graph.uncoveredFlowIds).toHaveLength(0);
    expect(graph.featureToServiceEdges.length).toBeGreaterThanOrEqual(2);
    expect(graph.serviceToTableEdges.length).toBe(2);
  });

  it('auto-derives capabilities by service when features[] is omitted', () => {
    const graph = buildCapabilityGraph(sampleData(false), 'zh');
    expect(graph.hasExplicitFeatures).toBe(false);
    expect(graph.capabilities).toHaveLength(1);
    expect(graph.capabilities[0].derived).toBe(true);
    expect(graph.capabilities[0].flowIds).toEqual(['FLOW-ORDER-1']);
    expect(graph.uncoveredFlowIds).toHaveLength(0);
  });
});
