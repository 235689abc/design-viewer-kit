import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { LinkageState } from '@design-viewer/schema';
import {
  buildCapabilityGraph,
  type CapabilityNode,
  type ServiceOverviewNode,
  type TableOverviewNode,
} from '../app/capabilityModel';
import { bi, useLocale, type Locale } from '../app/i18n';
import type { ProjectData } from '../app/useProjectData';
import './InteractiveArchCanvas.css';

type ViewMode = 'map' | 'cards' | 'linkage';

type FocusSelection =
  | { kind: 'feature'; id: string }
  | { kind: 'service'; id: string }
  | { kind: 'table'; id: string };

type MeasuredEdge = {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isWrite: boolean;
  active: boolean;
  dimmed: boolean;
};

function linkageGlyph(state: LinkageState): string {
  if (state === 'done') return '■';
  if (state === 'partial') return '◧';
  if (state === 'missing') return '□';
  return '·';
}

function linkageLabel(state: LinkageState, locale: Locale): string {
  if (state === 'done') return bi(locale, 'Linked', '已联调');
  if (state === 'partial') return bi(locale, 'Partial', '部分联调');
  if (state === 'missing') return bi(locale, 'Missing', '未联调');
  return bi(locale, 'N/A', '不适用');
}

function linkageClass(state: LinkageState): string {
  return `dv-link-pill dv-link-${state}`;
}

function shortTableName(full: string): string {
  const dot = full.indexOf('.');
  return dot >= 0 ? full.slice(dot + 1) : full;
}

function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(36, Math.abs(x2 - x1) * 0.48);
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

export function InteractiveArchCanvas(props: {
  data: ProjectData;
  initialView?: ViewMode;
  compact?: boolean;
}) {
  const { data, initialView = 'map', compact = false } = props;
  const [locale] = useLocale();
  const graph = useMemo(() => buildCapabilityGraph(data, locale), [data, locale]);

  const [viewMode, setViewMode] = useState<ViewMode>(initialView);
  const [activeGroup, setActiveGroup] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [pinned, setPinned] = useState<FocusSelection | null>(() =>
    graph.capabilities[0] ? { kind: 'feature', id: graph.capabilities[0].id } : null,
  );
  const [hovered, setHovered] = useState<FocusSelection | null>(null);
  const [showAllTables, setShowAllTables] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const shellRef = useRef<HTMLElement | null>(null);

  // Keep pinned selection valid if project data reloads
  useEffect(() => {
    if (!pinned && graph.capabilities[0]) {
      setPinned({ kind: 'feature', id: graph.capabilities[0].id });
      return;
    }
    if (pinned?.kind === 'feature' && !graph.capabilities.some((c) => c.id === pinned.id)) {
      setPinned(graph.capabilities[0] ? { kind: 'feature', id: graph.capabilities[0].id } : null);
    }
  }, [graph.capabilities, pinned]);

  const effectiveFocus = hovered ?? pinned;

  const normalizedQuery = query.trim().toLowerCase();

  const visibleCapabilities = useMemo(() => {
    return graph.capabilities.filter((cap) => {
      if (activeGroup !== 'ALL' && cap.group_zh !== activeGroup) return false;
      if (!normalizedQuery) return true;
      const haystack = [
        cap.id,
        cap.name_zh,
        cap.name_en,
        cap.group_zh,
        cap.group_en,
        cap.summary_zh,
        cap.summary_en,
        ...cap.flowIds,
        ...cap.serviceIds,
        ...cap.tables.map((t) => `${t.table} ${t.label}`),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [graph.capabilities, activeGroup, normalizedQuery]);

  // Compute connected sets for current focus
  const highlight = useMemo(() => {
    const featureIds = new Set<string>();
    const serviceIds = new Set<string>();
    const tableNames = new Set<string>();
    const tableOps = new Map<string, string>();

    if (!effectiveFocus) {
      return { hasFocus: false, featureIds, serviceIds, tableNames, tableOps };
    }

    if (effectiveFocus.kind === 'feature') {
      const cap = graph.capabilities.find((c) => c.id === effectiveFocus.id);
      if (cap) {
        featureIds.add(cap.id);
        for (const sid of cap.serviceIds) serviceIds.add(sid);
        for (const t of cap.tables) {
          tableNames.add(t.table);
          tableOps.set(t.table, t.ops);
        }
      }
    } else if (effectiveFocus.kind === 'service') {
      const svc = graph.services.find((s) => s.service.id === effectiveFocus.id);
      if (svc) {
        serviceIds.add(svc.service.id);
        for (const cid of svc.capabilityIds) featureIds.add(cid);
        for (const t of svc.touchedTables) {
          tableNames.add(t.table);
          tableOps.set(t.table, t.ops);
        }
      }
    } else if (effectiveFocus.kind === 'table') {
      const tbl = graph.tables.find((t) => t.canonicalName === effectiveFocus.id);
      if (tbl) {
        tableNames.add(tbl.canonicalName);
        for (const cid of tbl.capabilityIds) featureIds.add(cid);
        if (tbl.table.owner_service) serviceIds.add(tbl.table.owner_service);
        for (const sid of tbl.writerServices) serviceIds.add(sid);
        for (const sid of tbl.readerServices) serviceIds.add(sid);
      }
    }

    return { hasFocus: true, featureIds, serviceIds, tableNames, tableOps };
  }, [effectiveFocus, graph.capabilities, graph.services, graph.tables]);

  // Services shown in Lane 2
  const visibleServices = useMemo(() => {
    const capSvcSet = new Set<string>();
    for (const cap of visibleCapabilities) {
      for (const sid of cap.serviceIds) capSvcSet.add(sid);
    }
    const base =
      activeGroup === 'ALL' && !normalizedQuery
        ? graph.services
        : graph.services.filter((s) => capSvcSet.has(s.service.id) || highlight.serviceIds.has(s.service.id));
    return base.length > 0 ? base : graph.services;
  }, [graph.services, visibleCapabilities, activeGroup, normalizedQuery, highlight.serviceIds]);

  // Tables shown in Lane 3 (prioritize connected tables so user immediately sees what a feature reads/writes)
  const visibleTables = useMemo(() => {
    const capTableSet = new Set<string>();
    for (const cap of visibleCapabilities) {
      for (const t of cap.tables) capTableSet.add(t.table);
    }
    let list =
      activeGroup === 'ALL' && !normalizedQuery
        ? graph.tables
        : graph.tables.filter((t) => capTableSet.has(t.canonicalName) || highlight.tableNames.has(t.canonicalName));

    if (list.length === 0) list = graph.tables;

    const sorted = [...list].sort((a, b) => {
      const aHit = highlight.tableNames.has(a.canonicalName) ? 1 : 0;
      const bHit = highlight.tableNames.has(b.canonicalName) ? 1 : 0;
      if (aHit !== bHit) return bHit - aHit;
      const aWrite = highlight.tableOps.get(a.canonicalName)?.match(/[CUD]/) ? 1 : 0;
      const bWrite = highlight.tableOps.get(b.canonicalName)?.match(/[CUD]/) ? 1 : 0;
      if (aWrite !== bWrite) return bWrite - aWrite;
      return b.writeFlowCount - a.writeFlowCount || a.canonicalName.localeCompare(b.canonicalName);
    });

    if (showAllTables) return sorted;
    const minVisible = Math.max(14, highlight.tableNames.size + 4);
    return sorted.slice(0, minVisible);
  }, [graph.tables, visibleCapabilities, activeGroup, normalizedQuery, highlight.tableNames, highlight.tableOps, showAllTables]);

  // DOM measurement for real-time SVG curved architecture edges
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const featRefs = useRef<Map<string, HTMLElement>>(new Map());
  const svcRefs = useRef<Map<string, HTMLElement>>(new Map());
  const tblRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [svgSize, setSvgSize] = useState({ width: 0, height: 0 });
  const [measuredEdges, setMeasuredEdges] = useState<MeasuredEdge[]>([]);

  const setNodeRef = useCallback(
    (bucket: 'feat' | 'svc' | 'tbl', id: string) => (el: HTMLElement | null) => {
      const map = bucket === 'feat' ? featRefs.current : bucket === 'svc' ? svcRefs.current : tblRefs.current;
      if (el) {
        map.set(id, el);
      } else {
        map.delete(id);
      }
    },
    [],
  );

  const measureEdges = useCallback(() => {
    const container = canvasRef.current;
    if (!container || viewMode !== 'map') {
      setMeasuredEdges([]);
      return;
    }
    const cRect = container.getBoundingClientRect();
    if (cRect.width === 0 || cRect.height === 0) return;

    setSvgSize({ width: cRect.width, height: cRect.height });
    const next: MeasuredEdge[] = [];

    const visFeatIds = new Set(visibleCapabilities.map((c) => c.id));
    const visSvcIds = new Set(visibleServices.map((s) => s.service.id));
    const visTblIds = new Set(visibleTables.map((t) => t.canonicalName));

    // Lane 1 -> Lane 2 edges
    for (const edge of graph.featureToServiceEdges) {
      if (!visFeatIds.has(edge.featureId) || !visSvcIds.has(edge.serviceId)) continue;
      const fromEl = featRefs.current.get(edge.featureId);
      const toEl = svcRefs.current.get(edge.serviceId);
      if (!fromEl || !toEl) continue;
      const r1 = fromEl.getBoundingClientRect();
      const r2 = toEl.getBoundingClientRect();
      const active =
        highlight.hasFocus &&
        highlight.featureIds.has(edge.featureId) &&
        highlight.serviceIds.has(edge.serviceId);
      next.push({
        id: `f2s:${edge.id}`,
        x1: r1.right - cRect.left,
        y1: r1.top + r1.height / 2 - cRect.top,
        x2: r2.left - cRect.left,
        y2: r2.top + r2.height / 2 - cRect.top,
        isWrite: edge.hasWrite,
        active,
        dimmed: highlight.hasFocus && !active,
      });
    }

    // Lane 2 -> Lane 3 edges
    for (const edge of graph.serviceToTableEdges) {
      if (!visSvcIds.has(edge.serviceId) || !visTblIds.has(edge.table)) continue;
      const fromEl = svcRefs.current.get(edge.serviceId);
      const toEl = tblRefs.current.get(edge.table);
      if (!fromEl || !toEl) continue;
      const r1 = fromEl.getBoundingClientRect();
      const r2 = toEl.getBoundingClientRect();
      const active =
        highlight.hasFocus &&
        highlight.serviceIds.has(edge.serviceId) &&
        highlight.tableNames.has(edge.table);
      next.push({
        id: `s2t:${edge.id}`,
        x1: r1.right - cRect.left,
        y1: r1.top + r1.height / 2 - cRect.top,
        x2: r2.left - cRect.left,
        y2: r2.top + r2.height / 2 - cRect.top,
        isWrite: edge.isWrite,
        active,
        dimmed: highlight.hasFocus && !active,
      });
    }

    // Paint inactive edges first, active edges on top
    next.sort((a, b) => Number(a.active) - Number(b.active));
    setMeasuredEdges(next);
  }, [viewMode, visibleCapabilities, visibleServices, visibleTables, graph.featureToServiceEdges, graph.serviceToTableEdges, highlight]);

  useLayoutEffect(() => {
    measureEdges();
    const raf = window.requestAnimationFrame(measureEdges);
    return () => window.cancelAnimationFrame(raf);
  }, [measureEdges]);

  useEffect(() => {
    if (viewMode !== 'map') return;
    const onResize = () => measureEdges();
    window.addEventListener('resize', onResize);
    const el = canvasRef.current;
    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onResize);
      ro.observe(el);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [viewMode, measureEdges]);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      const el = shellRef.current;
      if (next) {
        if (el && typeof el.requestFullscreen === 'function' && !document.fullscreenElement) {
          el.requestFullscreen().catch(() => {
            // Fallback cleanly to fixed viewport overlay when native fullscreen is unavailable
          });
        }
      } else if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
      }
    };
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        // Keep sync when user exits native fullscreen via browser Escape
        setIsFullscreen(false);
      }
      window.requestAnimationFrame(measureEdges);
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFsChange);
    const t = window.setTimeout(measureEdges, 80);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFsChange);
      window.clearTimeout(t);
      window.requestAnimationFrame(measureEdges);
    };
  }, [isFullscreen, measureEdges]);

  // Selected entity details for the Inspector Panel
  const inspectedFeature: CapabilityNode | null =
    pinned?.kind === 'feature' ? graph.capabilities.find((c) => c.id === pinned.id) ?? null : null;
  const inspectedService: ServiceOverviewNode | null =
    pinned?.kind === 'service' ? graph.services.find((s) => s.service.id === pinned.id) ?? null : null;
  const inspectedTable: TableOverviewNode | null =
    pinned?.kind === 'table' ? graph.tables.find((t) => t.canonicalName === pinned.id) ?? null : null;

  const togglePin = (next: FocusSelection) => {
    setPinned((prev) => (prev && prev.kind === next.kind && prev.id === next.id ? null : next));
  };

  // Grouped capabilities for 'cards' view
  const groupedCapabilities = useMemo(() => {
    const map = new Map<string, { label_zh: string; label_en: string; items: CapabilityNode[] }>();
    for (const cap of visibleCapabilities) {
      const existing = map.get(cap.group_zh);
      if (existing) {
        existing.items.push(cap);
      } else {
        map.set(cap.group_zh, { label_zh: cap.group_zh, label_en: cap.group_en, items: [cap] });
      }
    }
    return Array.from(map.values());
  }, [visibleCapabilities]);

  return (
    <section
      ref={shellRef}
      className={`dv-arch-shell ${compact ? 'is-compact' : ''} ${isFullscreen ? 'is-fullscreen' : ''}`}
    >
      {/* Control Toolbar */}
      <div className="dv-arch-toolbar">
        <div className="dv-arch-tabs" role="tablist" aria-label={bi(locale, 'Architecture view mode', '架构视图模式')}>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'map'}
            className={`dv-arch-tab ${viewMode === 'map' ? 'is-active' : ''}`}
            onClick={() => setViewMode('map')}
          >
            {bi(locale, 'Interactive Architecture', '交互式全景架构图')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'cards'}
            className={`dv-arch-tab ${viewMode === 'cards' ? 'is-active' : ''}`}
            onClick={() => setViewMode('cards')}
          >
            {bi(locale, `Feature Catalog (${visibleCapabilities.length})`, `功能全景卡 (${visibleCapabilities.length})`)}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'linkage'}
            className={`dv-arch-tab ${viewMode === 'linkage' ? 'is-active' : ''}`}
            onClick={() => setViewMode('linkage')}
          >
            {bi(locale, '4-Way Linkage Matrix', '四端联调矩阵')}
          </button>
        </div>

        <div className="dv-arch-search-wrap">
          <input
            type="search"
            className="dv-arch-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={bi(locale, 'Filter features, services, or tables…', '筛选功能、服务或数据表…')}
          />
          {pinned && viewMode === 'map' && (
            <button type="button" className="dv-arch-clear-btn" onClick={() => setPinned(null)}>
              {bi(locale, 'Show all edges', '显示全图连线')}
            </button>
          )}
          <button
            type="button"
            className={`dv-arch-fs-btn ${isFullscreen ? 'is-active' : ''}`}
            onClick={toggleFullscreen}
            aria-pressed={isFullscreen}
            title={bi(locale, isFullscreen ? 'Exit fullscreen (Esc)' : 'Open panorama fullscreen', isFullscreen ? '退出全屏 (Esc)' : '全屏查看全景图')}
          >
            {isFullscreen ? bi(locale, '✕ Exit Fullscreen', '✕ 退出全屏') : bi(locale, '⛶ Fullscreen', '⛶ 全屏查看')}
          </button>
        </div>
      </div>

      {/* Domain Group Filter Bar */}
      {graph.groups.length > 1 && (
        <div className="dv-arch-groups">
          <button
            type="button"
            className={`dv-group-pill ${activeGroup === 'ALL' ? 'is-active' : ''}`}
            onClick={() => setActiveGroup('ALL')}
          >
            {bi(locale, `All (${graph.capabilities.length})`, `全部功能 (${graph.capabilities.length})`)}
          </button>
          {graph.groups.map((grp) => (
            <button
              key={grp.key}
              type="button"
              className={`dv-group-pill ${activeGroup === grp.key ? 'is-active' : ''}`}
              onClick={() => setActiveGroup(grp.key)}
            >
              {locale === 'zh' ? grp.label_zh : grp.label_en} ({grp.count})
            </button>
          ))}
        </div>
      )}

      {/* VIEW 1: INTERACTIVE 3-LANE ARCHITECTURE MAP */}
      {viewMode === 'map' && (
        <>
          <div className="dv-arch-legend">
            <span>
              <strong>{bi(locale, 'How to explore:', '交互提示：')}</strong>{' '}
              {bi(
                locale,
                'Hover or click any Feature, Service, or Table to trace its full end-to-end call chain & CRUD tables.',
                '悬停预览、点击锁定任意「功能模块 / 后端服务 / 数据表」，实时点亮完整调用链与读写数据表。',
              )}
            </span>
            <span className="dv-legend-keys">
              <span><i className="dv-line-solid" /> {bi(locale, 'Write (C/U/D)', '写入边')}</span>
              <span><i className="dv-line-dashed" /> {bi(locale, 'Read (R)', '读取边')}</span>
              <span>■ {bi(locale, 'Linked', '已联调')}</span>
              <span>◧ {bi(locale, 'Partial', '部分')}</span>
              <span>□ {bi(locale, 'Missing', '待补')}</span>
            </span>
          </div>

          <div className="dv-map-canvas" ref={canvasRef}>
            {/* SVG Overlay for curved edges */}
            <svg
              className="dv-map-svg"
              width={svgSize.width}
              height={svgSize.height}
              viewBox={`0 0 ${Math.max(1, svgSize.width)} ${Math.max(1, svgSize.height)}`}
              aria-hidden="true"
            >
              {measuredEdges.map((edge) => (
                <g key={edge.id}>
                  <path
                    d={bezierPath(edge.x1, edge.y1, edge.x2, edge.y2)}
                    className={`dv-edge-path ${edge.isWrite ? 'is-write' : 'is-read'} ${edge.active ? 'is-active' : ''} ${edge.dimmed ? 'is-dimmed' : ''}`}
                  />
                  {edge.active && (
                    <>
                      <circle cx={edge.x1} cy={edge.y1} r={3} className="dv-edge-dot" />
                      <circle cx={edge.x2} cy={edge.y2} r={3} className="dv-edge-dot" />
                    </>
                  )}
                </g>
              ))}
            </svg>

            {/* LANE 1: PRODUCT CAPABILITIES / FEATURES */}
            <div className="dv-lane">
              <div className="dv-lane-head">
                <span className="dv-lane-step">01</span>
                <div>
                  <div className="dv-lane-title">{bi(locale, 'Product Capabilities', '产品功能模块')}</div>
                  <div className="dv-lane-sub">
                    {bi(
                      locale,
                      `${visibleCapabilities.length} modules · user-facing & ops`,
                      `共 ${visibleCapabilities.length} 个核心功能 · 点击锁定链路`,
                    )}
                  </div>
                </div>
              </div>
              <div className="dv-lane-list">
                {visibleCapabilities.map((cap) => {
                  const isPinned = pinned?.kind === 'feature' && pinned.id === cap.id;
                  const isActive = highlight.featureIds.has(cap.id);
                  const isDimmed = highlight.hasFocus && !isActive;
                  return (
                    <button
                      key={cap.id}
                      type="button"
                      ref={setNodeRef('feat', cap.id)}
                      className={`dv-node dv-node-feature ${isPinned ? 'is-pinned' : ''} ${isActive ? 'is-active' : ''} ${isDimmed ? 'is-dimmed' : ''}`}
                      onMouseEnter={() => setHovered({ kind: 'feature', id: cap.id })}
                      onMouseLeave={() => setHovered(null)}
                      onClick={() => togglePin({ kind: 'feature', id: cap.id })}
                    >
                      <div className="dv-node-top">
                        <span className="dv-node-kicker">{locale === 'zh' ? cap.group_zh : cap.group_en}</span>
                        <span className="dv-node-counts">
                          {cap.flows.length} {bi(locale, 'fl', '流')} · {cap.tables.length} {bi(locale, 'tbl', '表')}
                        </span>
                      </div>
                      <div className="dv-node-name">{locale === 'zh' ? cap.name_zh : cap.name_en}</div>
                      <div className="dv-node-desc">{locale === 'zh' ? cap.summary_zh : cap.summary_en}</div>
                      <div className="dv-node-foot">
                        <span className="dv-mini-linkage" title={bi(locale, 'Frontend / Backend / DB / Admin', '前端 / 后端 / 数据库 / 后台')}>
                          <span>{bi(locale, 'FE', '前')}{linkageGlyph(cap.linkage.frontend)}</span>
                          <span>{bi(locale, 'BE', '后')}{linkageGlyph(cap.linkage.backend)}</span>
                          <span>{bi(locale, 'DB', '库')}{linkageGlyph(cap.linkage.database)}</span>
                          <span>{bi(locale, 'OP', '管')}{linkageGlyph(cap.linkage.admin)}</span>
                        </span>
                        {cap.findings.yellow > 0 && (
                          <span className="dv-node-flag">
                            {bi(locale, `${cap.findings.yellow} debt`, `${cap.findings.yellow} 欠账`)}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
                {visibleCapabilities.length === 0 && (
                  <p className="subtle">{bi(locale, 'No matching capabilities.', '没有匹配的功能模块。')}</p>
                )}
              </div>
            </div>

            {/* LANE 2: CORE SERVICES & BOUNDARIES */}
            <div className="dv-lane">
              <div className="dv-lane-head">
                <span className="dv-lane-step">02</span>
                <div>
                  <div className="dv-lane-title">{bi(locale, 'Services & Engines', '服务引擎与边界')}</div>
                  <div className="dv-lane-sub">
                    {bi(locale, `${visibleServices.length} services · API & workers`, `共 ${visibleServices.length} 个服务 · 端口与权责`)}
                  </div>
                </div>
              </div>
              <div className="dv-lane-list">
                {visibleServices.map((svcNode) => {
                  const sid = svcNode.service.id;
                  const isPinned = pinned?.kind === 'service' && pinned.id === sid;
                  const isActive = highlight.serviceIds.has(sid);
                  const isDimmed = highlight.hasFocus && !isActive;
                  return (
                    <button
                      key={sid}
                      type="button"
                      ref={setNodeRef('svc', sid)}
                      className={`dv-node dv-node-service ${svcNode.isExternal ? 'is-external' : ''} ${isPinned ? 'is-pinned' : ''} ${isActive ? 'is-active' : ''} ${isDimmed ? 'is-dimmed' : ''}`}
                      onMouseEnter={() => setHovered({ kind: 'service', id: sid })}
                      onMouseLeave={() => setHovered(null)}
                      onClick={() => togglePin({ kind: 'service', id: sid })}
                    >
                      <div className="dv-node-top">
                        <span className="dv-node-kicker">{svcNode.isExternal ? bi(locale, 'EXTERNAL', '外部系统') : (svcNode.service.ops?.port ? `:${svcNode.service.ops.port}` : 'SERVICE')}</span>
                        <span className="dv-node-counts">
                          {svcNode.ownedFlows.length} {bi(locale, 'fl', '流')} · {svcNode.ownedTables.length} {bi(locale, 'owned', '主表')}
                        </span>
                      </div>
                      <div className="dv-node-name">{locale === 'zh' ? svcNode.service.name_zh : svcNode.service.name_en}</div>
                      <div className="dv-node-mono">{sid}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* LANE 3: DATABASE TABLES */}
            <div className="dv-lane">
              <div className="dv-lane-head">
                <span className="dv-lane-step">03</span>
                <div style={{ flex: 1 }}>
                  <div className="dv-lane-title">{bi(locale, 'Database Tables', '数据库核心表')}</div>
                  <div className="dv-lane-sub">
                    {highlight.hasFocus
                      ? bi(
                          locale,
                          `${highlight.tableNames.size} touched / ${graph.tables.length} total`,
                          `当前链路触达 ${highlight.tableNames.size} 张 / 全库 ${graph.tables.length} 张`,
                        )
                      : bi(locale, `Top ${visibleTables.length} of ${graph.tables.length} tables`, `展示高频 ${visibleTables.length} / 全库 ${graph.tables.length} 张`)}
                  </div>
                </div>
                {graph.tables.length > 14 && (
                  <button
                    type="button"
                    className="dv-lane-toggle"
                    onClick={() => setShowAllTables((v) => !v)}
                  >
                    {showAllTables ? bi(locale, 'Compact', '收起') : bi(locale, `All ${graph.tables.length}`, `展开全部 ${graph.tables.length}`)}
                  </button>
                )}
              </div>
              <div className="dv-lane-list dv-lane-tables">
                {visibleTables.map((tblNode) => {
                  const name = tblNode.canonicalName;
                  const isPinned = pinned?.kind === 'table' && pinned.id === name;
                  const isActive = highlight.tableNames.has(name);
                  const isDimmed = highlight.hasFocus && !isActive;
                  const activeOps = highlight.tableOps.get(name);
                  const isWriteOp = activeOps ? /[CUD]/.test(activeOps) : tblNode.writeFlowCount > 0;
                  return (
                    <button
                      key={name}
                      type="button"
                      ref={setNodeRef('tbl', name)}
                      className={`dv-node dv-node-table ${isPinned ? 'is-pinned' : ''} ${isActive ? 'is-active' : ''} ${isDimmed ? 'is-dimmed' : ''}`}
                      onMouseEnter={() => setHovered({ kind: 'table', id: name })}
                      onMouseLeave={() => setHovered(null)}
                      onClick={() => togglePin({ kind: 'table', id: name })}
                    >
                      <div className="dv-tbl-row">
                        <span className="dv-tbl-name">{shortTableName(name)}</span>
                        {activeOps ? (
                          <span className={`dv-op-pill ${isWriteOp ? 'is-write' : 'is-read'}`}>{activeOps}</span>
                        ) : (
                          <span className="dv-tbl-meta">{tblNode.writeFlowCount}W</span>
                        )}
                      </div>
                      {(tblNode.table.label_zh || tblNode.table.label_en) && (
                        <div className="dv-tbl-label">
                          {locale === 'zh' ? tblNode.table.label_zh || tblNode.table.label_en : tblNode.table.label_en || tblNode.table.label_zh}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* LIVE ANATOMY INSPECTOR DRAWER */}
          {(inspectedFeature || inspectedService || inspectedTable) && (
            <div className="dv-inspector">
              {inspectedFeature && (
                <>
                  <div className="dv-inspector-head">
                    <div>
                      <div className="dv-inspector-badges">
                        <span className="dv-kind-badge">{bi(locale, 'FEATURE', '功能模块')}</span>
                        <span className="dv-group-tag">{locale === 'zh' ? inspectedFeature.group_zh : inspectedFeature.group_en}</span>
                        <span className="dv-mono-id">{inspectedFeature.id}</span>
                      </div>
                      <h3>{locale === 'zh' ? inspectedFeature.name_zh : inspectedFeature.name_en}</h3>
                      <p className="dv-inspector-desc">
                        {locale === 'zh' ? inspectedFeature.summary_zh : inspectedFeature.summary_en}
                      </p>
                    </div>
                    <div className="dv-inspector-actions">
                      <Link className="dv-btn-link" to="/features">
                        {bi(locale, 'Feature Map →', '进入功能地图 →')}
                      </Link>
                    </div>
                  </div>

                  {/* 4-Way Linkage Bar */}
                  <div className="dv-linkage-strip">
                    {(
                      [
                        ['frontend', bi(locale, 'User Frontend', '用户前端'), inspectedFeature.entry_ui],
                        ['backend', bi(locale, 'Backend Services', '后端服务'), inspectedFeature.serviceIds],
                        ['database', bi(locale, 'PostgreSQL Tables', '数据库表'), [`${inspectedFeature.tables.length} ${bi(locale, 'tables', '张表')} (${inspectedFeature.writeTableCount}W / ${inspectedFeature.readTableCount}R)`]],
                        ['admin', bi(locale, 'Admin Back-Office', 'Admin 运营后台'), inspectedFeature.entry_admin],
                      ] as Array<[keyof typeof inspectedFeature.linkage, string, string[]]>
                    ).map(([key, label, items]) => {
                      const state = inspectedFeature.linkage[key];
                      return (
                        <div key={key} className="dv-linkage-cell">
                          <div className="dv-linkage-cell-top">
                            <span className="dv-linkage-label">{label}</span>
                            <span className={linkageClass(state)}>
                              {linkageGlyph(state)} {linkageLabel(state, locale)}
                            </span>
                          </div>
                          <div className="dv-linkage-items">
                            {items.length > 0 ? items.join(' · ') : '—'}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="dv-inspector-cols">
                    <div>
                      <div className="dv-subhead">
                        {bi(locale, `Linked Flows (${inspectedFeature.flows.length})`, `承载的端到端业务流 (${inspectedFeature.flows.length})`)}
                      </div>
                      <ul className="dv-flow-links">
                        {inspectedFeature.flows.map((fl) => (
                          <li key={fl.id}>
                            <Link to={`/flows/${encodeURIComponent(fl.id)}`} className="dv-flow-link-card">
                              <span className="dv-flow-link-id">{fl.id}</span>
                              <span className="dv-flow-link-name">{locale === 'zh' ? fl.name_zh : fl.name_en}</span>
                              <span className="dv-flow-link-go">{bi(locale, 'Sequence →', '时序图 →')}</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <div className="dv-subhead">
                        {bi(locale, `Touched Tables (${inspectedFeature.tables.length})`, `读写的数据表 (${inspectedFeature.tables.length})`)}
                      </div>
                      <div className="dv-table-chips">
                        {inspectedFeature.tables.map((t) => (
                          <Link
                            key={t.table}
                            to={`/tables/${encodeURIComponent(t.table)}`}
                            className={`dv-table-chip ${t.isWrite ? 'is-write' : 'is-read'}`}
                            title={`${t.table} (${t.ops})`}
                          >
                            <span className={`dv-op-pill ${t.isWrite ? 'is-write' : 'is-read'}`}>{t.ops}</span>
                            <span className="dv-chip-name">{shortTableName(t.table)}</span>
                            {t.label && <span className="dv-chip-label">{t.label}</span>}
                          </Link>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {inspectedService && (
                <>
                  <div className="dv-inspector-head">
                    <div>
                      <div className="dv-inspector-badges">
                        <span className="dv-kind-badge">{bi(locale, 'SERVICE', '核心服务')}</span>
                        <span className="dv-mono-id">{inspectedService.service.id}</span>
                        {inspectedService.service.ops?.port && (
                          <span className="dv-group-tag">:{inspectedService.service.ops.port}</span>
                        )}
                      </div>
                      <h3>{locale === 'zh' ? inspectedService.service.name_zh : inspectedService.service.name_en}</h3>
                      <p className="dv-inspector-desc">
                        {bi(
                          locale,
                          `Owns ${inspectedService.ownedFlows.length} flows and ${inspectedService.ownedTables.length} database tables.`,
                          `负责 ${inspectedService.ownedFlows.length} 条业务流与 ${inspectedService.ownedTables.length} 张主表，支撑 ${inspectedService.capabilityIds.length} 个产品功能模块。`,
                        )}
                      </p>
                    </div>
                    <div className="dv-inspector-actions">
                      <Link className="dv-btn-link" to="/architecture">
                        {bi(locale, 'Architecture →', '服务架构总览 →')}
                      </Link>
                    </div>
                  </div>

                  <div className="dv-inspector-cols">
                    <div>
                      <div className="dv-subhead">{bi(locale, `Owned Flows (${inspectedService.ownedFlows.length})`, `归属业务流 (${inspectedService.ownedFlows.length})`)}</div>
                      <ul className="dv-flow-links">
                        {inspectedService.ownedFlows.map((fl) => (
                          <li key={fl.id}>
                            <Link to={`/flows/${encodeURIComponent(fl.id)}`} className="dv-flow-link-card">
                              <span className="dv-flow-link-id">{fl.id}</span>
                              <span className="dv-flow-link-name">{locale === 'zh' ? fl.name_zh : fl.name_en}</span>
                              <span className="dv-flow-link-go">{bi(locale, 'Open →', '查看 →')}</span>
                            </Link>
                          </li>
                        ))}
                        {inspectedService.ownedFlows.length === 0 && (
                          <li className="subtle">{bi(locale, 'Acts as caller / consumer service.', '作为入口/调用方或外部依赖服务参与流程。')}</li>
                        )}
                      </ul>
                    </div>
                    <div>
                      <div className="dv-subhead">{bi(locale, `Owned Tables (${inspectedService.ownedTables.length})`, `归属主表 (${inspectedService.ownedTables.length})`)}</div>
                      <div className="dv-table-chips">
                        {inspectedService.ownedTables.map((t) => (
                          <Link key={t.name} to={`/tables/${encodeURIComponent(t.name)}`} className="dv-table-chip is-write">
                            <span className="dv-chip-name">{shortTableName(t.name)}</span>
                            {(t.label_zh || t.label_en) && (
                              <span className="dv-chip-label">{locale === 'zh' ? t.label_zh : t.label_en}</span>
                            )}
                          </Link>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {inspectedTable && (
                <>
                  <div className="dv-inspector-head">
                    <div>
                      <div className="dv-inspector-badges">
                        <span className="dv-kind-badge">{bi(locale, 'TABLE', '数据表')}</span>
                        <span className="dv-group-tag">{inspectedTable.table.owner_service}</span>
                        <span className="dv-mono-id">{inspectedTable.canonicalName}</span>
                      </div>
                      <h3>
                        {shortTableName(inspectedTable.canonicalName)}{' '}
                        <span className="subtle" style={{ fontWeight: 400, fontSize: 14 }}>
                          {locale === 'zh' ? inspectedTable.table.label_zh : inspectedTable.table.label_en}
                        </span>
                      </h3>
                      {inspectedTable.table.notes && <p className="dv-inspector-desc">{inspectedTable.table.notes}</p>}
                    </div>
                    <div className="dv-inspector-actions">
                      <Link className="dv-btn-link" to={`/tables/${encodeURIComponent(inspectedTable.canonicalName)}`}>
                        {bi(locale, 'Table Schema →', '查看表结构与血缘 →')}
                      </Link>
                    </div>
                  </div>
                  <div className="dv-inspector-cols">
                    <div>
                      <div className="dv-subhead">{bi(locale, `Used by Capabilities (${inspectedTable.capabilityIds.length})`, `支撑的功能模块 (${inspectedTable.capabilityIds.length})`)}</div>
                      <div className="dv-table-chips">
                        {inspectedTable.capabilityIds.map((cid) => {
                          const c = graph.capabilities.find((x) => x.id === cid);
                          if (!c) return null;
                          return (
                            <button
                              key={cid}
                              type="button"
                              className="dv-table-chip is-write"
                              onClick={() => setPinned({ kind: 'feature', id: cid })}
                            >
                              <span className="dv-chip-name">{locale === 'zh' ? c.name_zh : c.name_en}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <div className="dv-subhead">{bi(locale, `Touching Flows (${inspectedTable.flowIds.length})`, `读写该表的流程 (${inspectedTable.flowIds.length})`)}</div>
                      <div className="dv-table-chips">
                        {inspectedTable.flowIds.map((fid) => (
                          <Link key={fid} to={`/flows/${encodeURIComponent(fid)}`} className="dv-table-chip is-read">
                            <span className="dv-chip-name">{fid}</span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* VIEW 2: GROUPED FEATURE CATALOG CARDS */}
      {viewMode === 'cards' && (
        <div className="dv-catalog">
          {groupedCapabilities.map((grp) => (
            <div key={grp.label_zh} className="dv-catalog-section">
              <div className="dv-catalog-section-head">
                <h3>{locale === 'zh' ? grp.label_zh : grp.label_en}</h3>
                <span className="subtle">{grp.items.length} {bi(locale, 'capabilities', '项核心功能')}</span>
              </div>
              <div className="dv-catalog-grid">
                {grp.items.map((cap) => (
                  <article key={cap.id} className="dv-cap-card">
                    <div className="dv-cap-card-head">
                      <div>
                        <div className="dv-mono-id">{cap.id}</div>
                        <h4>{locale === 'zh' ? cap.name_zh : cap.name_en}</h4>
                      </div>
                      <button
                        type="button"
                        className="dv-cap-trace-btn"
                        onClick={() => {
                          setPinned({ kind: 'feature', id: cap.id });
                          setViewMode('map');
                        }}
                      >
                        {bi(locale, 'Trace in Map', '图谱定位 →')}
                      </button>
                    </div>
                    <p className="dv-cap-summary">{locale === 'zh' ? cap.summary_zh : cap.summary_en}</p>

                    <div className="dv-cap-linkage-row">
                      <span className={linkageClass(cap.linkage.frontend)}>{bi(locale, 'FE', '前端')} {linkageGlyph(cap.linkage.frontend)}</span>
                      <span className={linkageClass(cap.linkage.backend)}>{bi(locale, 'BE', '后端')} {linkageGlyph(cap.linkage.backend)}</span>
                      <span className={linkageClass(cap.linkage.database)}>{bi(locale, 'DB', '数据库')} {linkageGlyph(cap.linkage.database)}</span>
                      <span className={linkageClass(cap.linkage.admin)}>{bi(locale, 'Admin', '后台')} {linkageGlyph(cap.linkage.admin)}</span>
                    </div>

                    {(cap.entry_ui.length > 0 || cap.entry_admin.length > 0) && (
                      <div className="dv-cap-routes">
                        {cap.entry_ui.length > 0 && (
                          <div>
                            <span className="dv-route-k">{bi(locale, 'UI', '用户端')}:</span> {cap.entry_ui.join(' · ')}
                          </div>
                        )}
                        {cap.entry_admin.length > 0 && (
                          <div>
                            <span className="dv-route-k">{bi(locale, 'Ops', '管理端')}:</span> {cap.entry_admin.join(' · ')}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="dv-cap-footer">
                      <div className="dv-cap-flows">
                        {cap.flows.map((fl) => (
                          <Link key={fl.id} to={`/flows/${encodeURIComponent(fl.id)}`} className="dv-mini-flow-pill">
                            {fl.id}
                          </Link>
                        ))}
                      </div>
                      <span className="subtle">
                        {cap.tables.length} {bi(locale, 'tables', '张表')} ({cap.writeTableCount}W / {cap.readTableCount}R)
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* VIEW 3: 4-WAY LINKAGE MATRIX */}
      {viewMode === 'linkage' && (
        <div className="dv-linkage-table-wrap">
          <table className="dv-linkage-table">
            <thead>
              <tr>
                <th>{bi(locale, 'Capability', '功能模块')}</th>
                <th>{bi(locale, 'Domain', '归属域')}</th>
                <th className="center">{bi(locale, 'Frontend', '用户前端')}</th>
                <th className="center">{bi(locale, 'Backend', '后端 API')}</th>
                <th className="center">{bi(locale, 'Database', '数据库')}</th>
                <th className="center">{bi(locale, 'Admin', 'Admin 后台')}</th>
                <th className="right">{bi(locale, 'Flows / Tables', '流程 / 表')}</th>
                <th className="right">{bi(locale, 'Inspect', '穿透')}</th>
              </tr>
            </thead>
            <tbody>
              {visibleCapabilities.map((cap) => (
                <tr key={cap.id}>
                  <td>
                    <div style={{ fontWeight: 700 }}>{locale === 'zh' ? cap.name_zh : cap.name_en}</div>
                    <div className="subtle" style={{ fontSize: 12 }}>{locale === 'zh' ? cap.summary_zh : cap.summary_en}</div>
                  </td>
                  <td><span className="dv-group-tag">{locale === 'zh' ? cap.group_zh : cap.group_en}</span></td>
                  <td className="center"><span className={linkageClass(cap.linkage.frontend)}>{linkageGlyph(cap.linkage.frontend)} {linkageLabel(cap.linkage.frontend, locale)}</span></td>
                  <td className="center"><span className={linkageClass(cap.linkage.backend)}>{linkageGlyph(cap.linkage.backend)} {linkageLabel(cap.linkage.backend, locale)}</span></td>
                  <td className="center"><span className={linkageClass(cap.linkage.database)}>{linkageGlyph(cap.linkage.database)} {linkageLabel(cap.linkage.database, locale)}</span></td>
                  <td className="center"><span className={linkageClass(cap.linkage.admin)}>{linkageGlyph(cap.linkage.admin)} {linkageLabel(cap.linkage.admin, locale)}</span></td>
                  <td className="right dv-mono-cell">{cap.flows.length} {bi(locale, 'fl', '流')} · {cap.tables.length} {bi(locale, 'tbl', '表')}</td>
                  <td className="right">
                    <button
                      type="button"
                      className="dv-cap-trace-btn"
                      onClick={() => {
                        setPinned({ kind: 'feature', id: cap.id });
                        setViewMode('map');
                      }}
                    >
                      {bi(locale, 'Trace', '定位')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
