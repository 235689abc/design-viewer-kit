import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { Feature } from '@design-viewer/schema';
import { bi, useLocale } from '../app/i18n';
import { useProjectData } from '../app/useProjectData';
import { InteractiveArchCanvas } from '../ui/InteractiveArchCanvas';
import './Features.css';

export function FeaturesPage() {
  const { data, loading, error } = useProjectData();
  const [locale] = useLocale();

  const features = useMemo<Feature[]>(() => data?.features ?? [], [data]);
  const flows = data?.flows ?? [];

  const referencedFlowIds = useMemo(() => {
    const set = new Set<string>();
    for (const feature of features) {
      for (const flowId of feature.flows ?? []) {
        set.add(flowId);
      }
    }
    return set;
  }, [features]);

  const coveredCount = flows.filter((flow) => referencedFlowIds.has(flow.id)).length;
  const uncoveredFlows = flows.filter((flow) => !referencedFlowIds.has(flow.id));

  return (
    <section className="page">
      <h1>{bi(locale, 'Feature Map', '功能地图')}</h1>
      <p className="subtle">
        {bi(
          locale,
          'Grouped product capabilities mapped to UI routes, backend flows, database tables, and admin controls.',
          '按业务域分组的产品功能全景，清晰展示每个功能的前端入口、后端流程、数据库表与四端联调状态。',
        )}
      </p>

      {loading && <p>{bi(locale, 'Loading features...', '正在加载功能...')}</p>}
      {error && (
        <p className="error">
          {bi(locale, 'Failed to load features: ', '加载功能失败:')}
          {error}
        </p>
      )}

      {!loading && !error && data && (
        <>
          <div className="health-strip">
            <div className="stat-block stat-block-info">
              <span className="stat-num">{features.length}</span>
              <span className="stat-label">{bi(locale, 'Declared Features', '已声明功能模块')}</span>
            </div>
            <div className="stat-block stat-block-info">
              <span className="stat-num">{coveredCount}</span>
              <span className="stat-label">{bi(locale, 'Covered flows', '被覆盖流程数')}</span>
            </div>
            <Link
              to="/flows"
              className={uncoveredFlows.length > 0 ? 'stat-block stat-block-yellow' : 'stat-block stat-block-green'}
            >
              <span className="stat-num">{uncoveredFlows.length}</span>
              <span className="stat-label">{bi(locale, 'Flows without a feature', '未挂任何功能的流程数')}</span>
            </Link>
          </div>

          {features.length === 0 ? (
            <>
              <div className="card" style={{ marginBottom: 'var(--dv-sp-4)' }}>
                <h2>{bi(locale, 'Auto-derived capability view (no explicit features[] declared)', '自动推演视图（清单尚未声明 features[]）')}</h2>
                <p>
                  {bi(
                    locale,
                    'Add a top-level features[] array in flows.json to customize groups, UI/Admin routes, and 4-way linkage.',
                    '在 flows.json 顶层增加 features[] 即可自定义功能分组、用户端/管理端入口与四端联调状态。当前自动按服务域展示推演视图：',
                  )}
                </p>
                <pre className="feat-example">{`"features": [
  {
    "id": "FEAT-001",
    "name_en": "Place order",
    "name_zh": "下单",
    "group": "交易核心",
    "summary_zh": "提交限价委托并实时落库",
    "entry_ui": ["/trade"],
    "entry_admin": ["#/exchange/books"],
    "linkage": { "frontend": "done", "backend": "done", "database": "done", "admin": "done" },
    "flows": ["FLOW-ORDER-CREATE"]
  }
]`}</pre>
              </div>
              <InteractiveArchCanvas data={data} initialView="cards" />
            </>
          ) : (
            <InteractiveArchCanvas data={data} initialView="cards" />
          )}

          <div className="card feat-reverse">
            <h2>{bi(locale, 'Flows not mapped to any feature', '未被任何功能引用的流程')}</h2>
            {uncoveredFlows.length === 0 ? (
              <p className="subtle">
                {bi(locale, 'None — every flow is mapped to at least one feature.', '无——所有流程均已被功能模块覆盖。')}
              </p>
            ) : (
              <ul className="inline-list">
                {uncoveredFlows.map((flow) => (
                  <li key={flow.id}>
                    <Link to={`/flows/${encodeURIComponent(flow.id)}`} className="item-title">
                      {flow.id}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
