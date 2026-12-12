(function () {
  const DATA_URL = 'data/benchmark_percentiles_v2.json';
  const LIFT_DATA_URL = 'data/benchmark_lift_percentiles_v1.json';
  const COVERAGE_DATA_URL = 'data/benchmark_coverage_v1.json?v=20261126';
  const SINGLE_LIFT_SETTINGS = {
    B: { label: 'Bench-only', url: 'data/benchmark_bench_only_v1.json', metric: 'bench_kg', valueKey: 'benchKg', resultKey: 'bench' },
    D: { label: 'Deadlift-only', url: 'data/benchmark_deadlift_only_v1.json', metric: 'deadlift_kg', valueKey: 'deadliftKg', resultKey: 'deadlift' }
  };
  const STANDARD_MAP = {
    ipf: ['IPF'],
    usapl: ['USAPL'],
    uspa: ['USPA', 'IPL'],
    wrpf: ['WRPF']
  };
  const COMPARISON_SOURCES = Object.freeze(Object.fromEntries([
    ['ctpa', 'Taiwan · CTPA', 'ipf', 'CTPA', 'IPF', 'tested'],
    ['ipf_china', 'China · IPF-China', 'ipf', 'IPF-China', 'IPF', 'tested'],
    ['ipl_china', 'China · IPL-China', 'uspa', 'IPL-China', 'IPL', 'unknown'],
    ['ps', 'Singapore · PS', 'ipf', 'PS', 'IPF', 'tested'],
    ['map', 'Malaysia · MAP', 'ipf', 'MAP', 'IPF', 'tested'],
    ['jpa', 'Japan · JPA', 'ipf', 'JPA', 'IPF', 'tested'],
    ['asianpf', 'Asian meets · AsianPF', 'ipf', 'AsianPF', 'IPF', 'tested']
  ].map(([key, label, standardKey, sourceFederation, parentFederation, testedStatus]) =>
    [key, Object.freeze({ label, standardKey, sourceFederation, parentFederation, testedStatus })])));

  function comparisonStandards(key) {
    return STANDARD_MAP[COMPARISON_SOURCES[key]?.standardKey || key] || [];
  }

  function matchesSelectedSource(record, key) {
    const source = COMPARISON_SOURCES[key];
    return !source || (record.sourceFederation === source.sourceFederation
      && record.parentFederation === source.parentFederation
      && record.testedStatus === source.testedStatus);
  }
  const SEX_MAP = {
    men: 'M',
    women: 'F'
  };
  const AUTO_TESTED_ORDER = {
    ipf: ['tested', 'unknown', 'untested'],
    usapl: ['tested', 'unknown', 'untested'],
    uspa: ['unknown', 'tested', 'untested'],
    wrpf: ['unknown', 'tested', 'untested']
  };

  let loadPromise = null;
  let indexed = null;
  let liftLoadPromise = null;
  let liftIndexed = null;
  const singleLiftStores = { B: { promise: null, indexed: null }, D: { promise: null, indexed: null } };
  let coveragePromise = null;

  function coverageKey(event, record, metric) {
    return [event, 'Raw', 'Open', record.benchmarkStandard, record.sourceFederation || '',
      record.parentFederation || '', record.sex, record.testedStatus,
      normalizeClass(record.weightClass?.normalizedValue), metric, record.period?.key || 'recent_10_years'].join('|');
  }

  async function loadCoverage() {
    if (!coveragePromise) {
      coveragePromise = fetch(COVERAGE_DATA_URL, { cache: 'force-cache' })
        .then((response) => {
          if (!response.ok) throw new Error('Coverage download failed.');
          return response.json();
        })
        .then((data) => {
          const fields = ['event', 'equipment', 'ageDivision', 'benchmarkStandard', 'sourceFederation',
            'parentFederation', 'sex', 'testedStatus', 'weightClass', 'scoreType', 'period'];
          if (data?.schemaVersion !== '1.0.0' || !data.groups || typeof data.groups !== 'object'
              || data.minimumSampleSize !== 50 || JSON.stringify(data.groupKeyFields) !== JSON.stringify(fields)) {
            throw new Error('Invalid coverage metadata.');
          }
          const smallSbdIndex = new Map();
          const smallSbdLiftIndex = new Map();
          Object.entries(data.groups).forEach(([key, coverage]) => {
            const parts = key.split('|');
            if (parts.length !== 11 || parts[0] !== 'SBD' || parts[1] !== 'Raw' || parts[2] !== 'Open'
                || !['total_kg', 'squat_kg', 'bench_kg', 'deadlift_kg'].includes(parts[9]) || parts[10] !== 'recent_10_years'
                || !validCoverage(coverage, data.period) || coverage.sampleSize >= 50) return;
            const record = { event: 'SBD', equipment: 'Raw', ageDivision: 'Open', benchmarkStandard: parts[3],
              sourceFederation: parts[4], parentFederation: parts[5], sex: parts[6], testedStatus: parts[7],
              weightClass: { normalizedValue: parts[8] }, scoreType: parts[9], period: data.period,
              sampleSize: coverage.sampleSize, rowsBeforeDedup: coverage.rowsBeforeDedup,
              coverage, coverageStatus: 'ready' };
            const index = indexKey(parts[3], parts[6], parts[7], parts[8], parts[9]);
            const target = parts[9] === 'total_kg' ? smallSbdIndex : smallSbdLiftIndex;
            const list = target.get(index) || [];
            list.push(record);
            target.set(index, list);
          });
          smallSbdIndex.forEach((list) => list.sort((a, b) => b.sampleSize - a.sampleSize));
          smallSbdLiftIndex.forEach((list) => list.sort((a, b) => b.sampleSize - a.sampleSize));
          return { ...data, smallSbdIndex, smallSbdLiftIndex };
        })
        .catch((error) => { coveragePromise = null; throw error; });
    }
    return coveragePromise;
  }

  function validCoverage(value, period) {
    return Number.isInteger(value?.sampleSize) && value.sampleSize > 0
      && Number.isInteger(value.rowsBeforeDedup) && value.rowsBeforeDedup >= value.sampleSize
      && Number.isInteger(value.meetCount) && value.meetCount > 0 && value.meetCount <= value.rowsBeforeDedup
      && /^\d{4}-\d{2}-\d{2}$/.test(value.firstMeetDate) && /^\d{4}-\d{2}-\d{2}$/.test(value.lastMeetDate)
      && value.firstMeetDate <= value.lastMeetDate && value.firstMeetDate >= period?.startDate
      && value.lastMeetDate <= period?.endDate;
  }

  function sameCoverageSnapshot(data, source) {
    return !!source?.sourceRevision && data.source?.sourceRevision === source.sourceRevision
      && data.source?.sourceDataAsOf === source.sourceDataAsOf;
  }

  async function withCoverage(event, record, metric, source) {
    if (!record) return null;
    try {
      const data = await loadCoverage();
      const coverage = data.groups[coverageKey(event, record, metric)];
      if (!sameCoverageSnapshot(data, source) || !validCoverage(coverage, record.period)
          || coverage.sampleSize !== record.sampleSize || coverage.rowsBeforeDedup !== record.rowsBeforeDedup) {
        return { ...record, coverage: null, coverageStatus: 'unavailable' };
      }
      return { ...record, coverage, coverageStatus: 'ready' };
    } catch (_) {
      // Supplement failure must not hide otherwise valid percentiles or targets.
      return { ...record, coverage: null, coverageStatus: 'fetch_error' };
    }
  }

  async function missingSbdContext(store, input) {
    const common = { event: 'SBD', source: store.source, disclaimer: store.disclaimer };
    try {
      const data = await loadCoverage();
      if (!sameCoverageSnapshot(data, store.source)) return { ...common, status: 'unavailable', coverageStatus: 'unavailable' };
      // Only describe small groups when the existing scoring selector found nothing.
      // Never put metadata-only records in the score index or use them to pick a new ready source.
      const record = findRecord({ index: data.smallSbdIndex }, input, 'total_kg');
      if (!record) return { ...common, status: 'unavailable', coverageStatus: 'ready' };
      return { ...common, status: 'insufficient_data', sampleSize: record.sampleSize,
        match: matchContext(record), coverageStatus: 'ready',
        total: { status: 'unavailable' }, dots: { status: 'unavailable' } };
    } catch (_) {
      return { ...common, status: 'unavailable', coverageStatus: 'fetch_error' };
    }
  }

  function normalizeClass(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/kg$/i, '').trim();
  }

  function indexKey(standard, sex, testedStatus, weightClass, scoreType) {
    return [standard, sex, testedStatus, normalizeClass(weightClass), scoreType].join('|');
  }

  async function loadData() {
    if (indexed) return indexed;
    if (!loadPromise) {
      loadPromise = fetch(DATA_URL, { cache: 'force-cache' })
        .then((response) => {
          if (!response.ok) {
            throw new Error(`Benchmark data request failed with ${response.status}`);
          }
          return response.json();
        })
        .then((data) => {
          indexed = buildIndex(data);
          return indexed;
        })
        .catch((error) => {
          loadPromise = null;
          throw error;
        });
    }
    return loadPromise;
  }

  function buildIndex(data) {
    const index = new Map();
    const records = Array.isArray(data.benchmarks) ? data.benchmarks : [];

    records.forEach((record) => {
      const key = indexKey(
        record.benchmarkStandard,
        record.sex,
        record.testedStatus,
        record.weightClass && record.weightClass.normalizedValue,
        record.scoreType
      );
      const list = index.get(key) || [];
      list.push(record);
      index.set(key, list);
    });

    index.forEach((list) => {
      list.sort((a, b) => Number(b.sampleSize || 0) - Number(a.sampleSize || 0));
    });

    return {
      raw: data,
      index,
      source: data.source || {},
      disclaimer: data.disclaimer || ''
    };
  }

  function buildLiftIndex(data) {
    if (!data || data.schemaVersion !== '1.0.0' || !data.groups || typeof data.groups !== 'object') {
      throw new Error('Invalid individual-lift benchmark dataset schema.');
    }
    if (data.scope?.event && data.scope.event !== 'SBD') {
      throw new Error('SBD lift benchmarks must not contain a different event.');
    }
    const index = new Map();
    Object.values(data.groups).forEach((group) => {
      if (!group || !group.weightClass || !group.lifts) return;
      ['squat_kg', 'bench_kg', 'deadlift_kg'].forEach((lift) => {
        const key = indexKey(group.benchmarkStandard, group.sex, group.testedStatus, group.weightClass.normalizedValue, lift);
        const list = index.get(key) || [];
        list.push({ group, lift: group.lifts[lift] || { status: 'unavailable' } });
        index.set(key, list);
      });
    });
    index.forEach((list) => list.sort((a, b) => Number(b.lift.sampleSize || 0) - Number(a.lift.sampleSize || 0)));
    return { raw: data, index, source: data.source || {}, scope: data.scope || {} };
  }

  async function loadLiftData() {
    if (liftIndexed) return liftIndexed;
    if (!liftLoadPromise) {
      liftLoadPromise = fetch(LIFT_DATA_URL, { cache: 'force-cache' })
        .then((response) => {
          if (!response.ok) throw new Error(`Individual-lift benchmark request failed with ${response.status}`);
          return response.json();
        })
        .then((data) => {
          liftIndexed = buildLiftIndex(data);
          return liftIndexed;
        })
        .catch((error) => {
          liftLoadPromise = null;
          throw error;
        });
    }
    return liftLoadPromise;
  }

  function statusOrder(standardKey, requestedStatus) {
    const source = COMPARISON_SOURCES[standardKey];
    if (source) return !requestedStatus || requestedStatus === 'auto' || requestedStatus === source.testedStatus
      ? [source.testedStatus] : [];
    if (requestedStatus && requestedStatus !== 'auto') return [requestedStatus];
    return AUTO_TESTED_ORDER[standardKey] || ['tested', 'unknown', 'untested'];
  }

  function findRecord(store, input, scoreType) {
    const standardCandidates = comparisonStandards(input.standardKey);
    const sex = SEX_MAP[input.sex] || input.sex;
    const weightClass = normalizeClass(input.weightClass);
    const testedStatuses = statusOrder(input.standardKey, input.testedStatus || 'auto');

    for (const testedStatus of testedStatuses) {
      const candidates = [];
      standardCandidates.forEach((standard) => {
        const key = indexKey(standard, sex, testedStatus, weightClass, scoreType);
        const list = store.index.get(key);
        if (list && list.length) candidates.push(...list.filter((record) => matchesSelectedSource(record, input.standardKey)));
      });
      if (candidates.length) {
        candidates.sort((a, b) => Number(b.sampleSize || 0) - Number(a.sampleSize || 0));
        return candidates[0];
      }
    }

    return null;
  }

  function findLiftRecord(store, input, lift) {
    const standardCandidates = comparisonStandards(input.standardKey);
    const sex = SEX_MAP[input.sex] || input.sex;
    const weightClass = normalizeClass(input.weightClass);
    const testedStatuses = statusOrder(input.standardKey, input.testedStatus || 'auto');
    for (const testedStatus of testedStatuses) {
      const candidates = [];
      standardCandidates.forEach((standard) => {
        const list = store.index.get(indexKey(standard, sex, testedStatus, weightClass, lift));
        if (list) candidates.push(...list.filter(({ group }) => matchesSelectedSource(group, input.standardKey)));
      });
      if (candidates.length) {
        candidates.sort((a, b) => Number(b.lift.sampleSize || 0) - Number(a.lift.sampleSize || 0));
        return candidates[0];
      }
    }
    return null;
  }

  function percentileFor(value, percentiles) {
    if (!Number.isFinite(value) || !percentiles) return null;
    let current = null;
    for (let point = 1; point <= 99; point += 1) {
      const threshold = Number(percentiles[String(point)]);
      if (!Number.isFinite(threshold)) continue;
      if (value >= threshold) {
        current = point;
      } else {
        break;
      }
    }
    return current;
  }

  function nextBenchmark(value, percentiles) {
    if (!Number.isFinite(value) || !percentiles) return null;
    for (let point = 1; point <= 99; point += 1) {
      const threshold = Number(percentiles[String(point)]);
      if (Number.isFinite(threshold) && threshold > value) {
        return {
          percentile: point,
          threshold,
          gap: Math.max(0, threshold - value)
        };
      }
    }
    return null;
  }

  function milestoneThresholds(percentiles) {
    return {
      p50: Number(percentiles['50']),
      p75: Number(percentiles['75']),
      p90: Number(percentiles['90']),
      p95: Number(percentiles['95']),
      p99: Number(percentiles['99'])
    };
  }

  function scoreContext(value, record) {
    if (!record || !Number.isFinite(value) || !Number.isInteger(record.sampleSize) || record.sampleSize < 50) {
      return { status: 'unavailable' };
    }
    const percentile = percentileFor(value, record.percentiles);
    return {
      status: 'ready',
      value,
      percentile,
      percentileLabel: percentile ? `Around P${percentile}` : 'Below P1',
      nextBenchmark: nextBenchmark(value, record.percentiles),
      thresholds: milestoneThresholds(record.percentiles),
      sampleSize: record.sampleSize,
      coverage: record.coverage || null,
      coverageStatus: record.coverageStatus || 'unavailable',
      testedStatus: record.testedStatus,
      benchmarkStandard: record.benchmarkStandard,
      sourceFederation: record.sourceFederation,
      parentFederation: record.parentFederation,
      period: record.period,
      weightClass: record.weightClass && record.weightClass.normalizedValue
    };
  }

  function matchContext(record) {
    if (!record) return null;
    return {
      benchmarkStandard: record.benchmarkStandard,
      sourceFederation: record.sourceFederation,
      parentFederation: record.parentFederation,
      sex: record.sex,
      testedStatus: record.testedStatus,
      weightClass: record.weightClass && record.weightClass.normalizedValue,
      sampleSize: record.sampleSize,
      rowsBeforeDedup: record.rowsBeforeDedup,
      period: record.period,
      coverage: record.coverage || null,
      coverageStatus: record.coverageStatus || 'unavailable'
    };
  }

  async function getBenchmarkContext(input) {
    if (input.event && input.event !== 'SBD') {
      return { status: 'unavailable', reason: 'Total/DOTS benchmarks apply only to SBD competitions.' };
    }
    try {
      const store = await loadData();
      const [totalRecord, dotsRecord] = await Promise.all([
        withCoverage('SBD', findRecord(store, input, 'total_kg'), 'total_kg', store.source),
        withCoverage('SBD', findRecord(store, input, 'dots'), 'dots', store.source)
      ]);
      const primaryRecord = totalRecord || dotsRecord;

      if (!primaryRecord) {
        return missingSbdContext(store, input);
      }

      return {
        status: 'ready',
        source: store.source,
        disclaimer: store.disclaimer,
        match: matchContext(primaryRecord),
        total: scoreContext(Number(input.totalKg), totalRecord),
        dots: scoreContext(Number(input.dots), dotsRecord)
      };
    } catch (error) {
      return {
        status: 'fetch_error',
        reason: 'Benchmark data could not be loaded.',
        error: error && error.message ? error.message : String(error)
      };
    }
  }

  async function getBenchmarkThreshold(input) {
    if (input.event && input.event !== 'SBD') {
      return { status: 'unavailable', reason: 'Total/DOTS thresholds apply only to SBD competitions.' };
    }
    try {
      const store = await loadData();
      const record = findRecord(store, input, input.scoreType || 'total_kg');
      const percentile = Number(input.percentile);
      if (!record || !Number.isInteger(percentile) || percentile < 1 || percentile > 99) {
        return {
          status: 'unavailable',
          reason: 'No matching benchmark threshold is available.',
          source: store.source,
          disclaimer: store.disclaimer
        };
      }

      const threshold = Number(record.percentiles && record.percentiles[String(percentile)]);
      if (!Number.isFinite(threshold)) {
        return {
          status: 'unavailable',
          reason: 'Requested percentile threshold is unavailable.',
          source: store.source,
          disclaimer: store.disclaimer
        };
      }

      return {
        status: 'ready',
        percentile,
        threshold,
        source: store.source,
        disclaimer: store.disclaimer,
        match: matchContext(record)
      };
    } catch (error) {
      return {
        status: 'fetch_error',
        reason: 'Benchmark data could not be loaded.',
        error: error && error.message ? error.message : String(error)
      };
    }
  }

  function liftScoreContext(value, record, input, sourceGroupKey) {
    const requestedStatus = input.testedStatus && input.testedStatus !== 'auto' ? input.testedStatus : 'unknown';
    const baseResult = {
      metric: input.metric,
      enteredValueKg: value,
      benchmarkGroupKey: sourceGroupKey,
      testedStatus: requestedStatus
    };
    if (!Number.isFinite(value) || value <= 0) return { ...baseResult, status: 'invalid_input', percentile: null, percentileLabel: null, sampleSize: null, rowsBeforeDedup: null };
    if (!record || !record.lift || record.lift.status !== 'ready') return { ...baseResult, status: 'unavailable', percentile: null, percentileLabel: null, sampleSize: null, rowsBeforeDedup: null };
    const score = scoreContext(value, { ...record.lift, testedStatus: record.group.testedStatus,
      benchmarkStandard: record.group.benchmarkStandard, sourceFederation: record.group.sourceFederation,
      parentFederation: record.group.parentFederation, period: record.group.period, weightClass: record.group.weightClass });
    if (score.percentile === 99 && value > Number(record.lift.percentiles['99'])) score.percentileLabel = 'P99+';
    return { ...baseResult, ...score, rowsBeforeDedup: record.lift.rowsBeforeDedup, metric: input.metric, enteredValueKg: value, benchmarkGroupKey: sourceGroupKey, testedStatus: record.group.testedStatus };
  }

  async function getLiftBenchmarkContext(input) {
    if (input.event && input.event !== 'SBD') {
      return { status: 'unavailable', reason: 'These lift benchmarks describe SBD participants only.' };
    }
    const lifts = ['squat_kg', 'bench_kg', 'deadlift_kg'];
    const valueKeys = { squat_kg: ['squatKg', 'squat_kg'], bench_kg: ['benchKg', 'bench_kg'], deadlift_kg: ['deadliftKg', 'deadlift_kg'] };
    try {
      const store = await loadLiftData();
      const results = {};
      let matchedGroup = null;
      await Promise.all(lifts.map(async (lift) => {
        const liftInput = { ...input, ...(input.liftComparisons?.[lift] || {}) };
        const selected = findLiftRecord(store, liftInput, lift);
        if (selected && !matchedGroup) matchedGroup = selected.group;
        const enriched = selected?.lift.status === 'ready'
          ? await withCoverage('SBD', { ...selected.group, ...selected.lift }, lift, store.source) : null;
        const record = enriched ? { ...selected, lift: { ...selected.lift, coverage: enriched.coverage,
          coverageStatus: enriched.coverageStatus } } : selected;
        const group = record && record.group;
        const groupKey = group
          ? [group.benchmarkStandard, group.sourceFederation, group.parentFederation || '', group.sex, group.testedStatus, group.weightClass.normalizedValue, group.period && group.period.key].join('|')
          : null;
        const rawValue = valueKeys[lift].map((key) => input[key]).find((value) => value !== undefined);
        results[lift] = liftScoreContext(Number(rawValue), record, { ...liftInput, metric: lift }, groupKey);
      }));
      return {
        status: matchedGroup ? 'ready' : 'unavailable',
        source: store.source,
        match: matchedGroup ? matchContext({ ...matchedGroup, sampleSize: null }) : null,
        ...results
      };
    } catch (error) {
      return { status: 'fetch_error', reason: 'Individual-lift benchmark data could not be loaded.', error: error && error.message ? error.message : String(error) };
    }
  }

  // Dedicated SBD lift trial: baseline, next distinct weight and custom target
  // all use the same selected record. Existing result/milestone APIs stay intact.
  async function getLiftScenarioContext(input = {}) {
    if (SINGLE_LIFT_SETTINGS[input.event]) return getSingleLiftScenarioContext(input, input.event);
    const metric = input.metric;
    const enteredKg = Number(input.enteredKg);
    const hasTarget = input.targetKg !== undefined && input.targetKg !== null;
    const targetKg = hasTarget ? Number(input.targetKg) : null;
    if (input.event !== 'SBD' || !['squat_kg', 'bench_kg', 'deadlift_kg'].includes(metric)
        || !Number.isFinite(enteredKg) || enteredKg <= 0
        || (hasTarget && (!Number.isFinite(targetKg) || targetKg <= 0))) {
      return { status: 'invalid_input', reason: 'Use a positive SBD lift result and target.' };
    }
    try {
      const store = await loadLiftData();
      const selected = findLiftRecord(store, input, metric);
      if (!selected) {
        const common = { event: 'SBD', metric, source: store.source };
        try {
          const data = await loadCoverage();
          if (!sameCoverageSnapshot(data, store.source)) return { ...common, status: 'unavailable' };
          const small = findRecord({ index: data.smallSbdLiftIndex }, input, metric);
          return small
            ? { ...common, status: 'insufficient_data', sampleSize: small.sampleSize, match: matchContext(small) }
            : { ...common, status: 'unavailable' };
        } catch (_) {
          return { ...common, status: 'unavailable', coverageStatus: 'fetch_error' };
        }
      }
      const { group, lift } = selected;
      const groupKey = JSON.stringify(['SBD', metric, group.benchmarkStandard, group.sourceFederation,
        group.parentFederation || '', group.sex, group.testedStatus, group.weightClass.normalizedValue,
        group.period?.key, group.period?.startDate, group.period?.endDate, store.source.sourceRevision]);
      if (input.expectedGroupKey && input.expectedGroupKey !== groupKey) {
        return { status: 'group_changed', metric, reason: 'The comparison group changed. Reload the lift baseline before previewing.' };
      }
      const raw = { ...group, ...lift };
      const record = Number.isInteger(lift.sampleSize) && lift.sampleSize > 0
        ? await withCoverage('SBD', raw, metric, store.source) : raw;
      const common = { event: 'SBD', metric, groupKey, source: store.source, match: matchContext(record) };
      if (Number.isInteger(lift.sampleSize) && lift.sampleSize < 50) {
        return { ...common, status: 'insufficient_data', sampleSize: lift.sampleSize };
      }
      if (lift.status !== 'ready') return { ...common, status: 'unavailable' };
      if (!hasValidDistribution(record)) {
        return { ...common, status: 'invalid_data', reason: 'The lift percentile distribution is incomplete or invalid.' };
      }
      const scoreRecord = { group, lift: record };
      const scoreInput = { ...input, metric };
      const baseline = liftScoreContext(enteredKg, scoreRecord, scoreInput, groupKey);
      const next = nextBenchmark(enteredKg, record.percentiles);
      const nextThreshold = next ? {
        thresholdKg: next.threshold,
        gapKg: next.gap,
        increasePercent: next.gap / enteredKg * 100,
        firstPercentile: next.percentile,
        reachedPercentile: percentileFor(next.threshold, record.percentiles)
      } : null;
      const projected = hasTarget ? liftScoreContext(targetKg, scoreRecord, scoreInput, groupKey) : null;
      const deltaKg = hasTarget ? targetKg - enteredKg : null;
      if ((nextThreshold && !Number.isFinite(nextThreshold.increasePercent))
          || (hasTarget && (!Number.isFinite(deltaKg) || !Number.isFinite(deltaKg / enteredKg * 100)))) {
        return { ...common, status: 'invalid_input', reason: 'The target is outside the supported numeric range.' };
      }
      return { ...common, status: 'ready', baseline, nextThreshold, projected,
        deltaKg, increasePercent: hasTarget ? deltaKg / enteredKg * 100 : null };
    } catch (error) {
      return { status: 'fetch_error', metric, reason: 'SBD lift scenario data could not be loaded.',
        error: error?.message || String(error) };
    }
  }

  async function getLiftMilestoneContext(input) {
    if (input.event && input.event !== 'SBD') {
      return { status: 'unavailable', reason: 'These lift milestones describe SBD participants only.' };
    }
    try {
      const store = await loadLiftData();
      const record = findLiftRecord(store, input, input.metric);
      if (!record || !record.lift || record.lift.status !== 'ready') return { status: 'unavailable' };
      const enteredKg = Number(input.enteredKg);
      if (!Number.isFinite(enteredKg) || enteredKg <= 0) return { status: 'unavailable' };
      const currentLabel = String(input.currentPercentile || '');
      const current = currentLabel === 'Below P1' ? 0 : Number((currentLabel.match(/\d+/) || [input.currentPercentile])[0]);
      const milestones = current <= 0 ? [1] : current >= 99 ? [] : [5,10,15,20,25,30,35,40,45,50,55,60,65,70,75,80,85,90,95,99].filter((p) => p > current);
      const next = milestones.map((percentile) => ({ percentile, thresholdKg: Number(record.lift.percentiles[String(percentile)]) })).find((item) => Number.isFinite(item.thresholdKg) && item.thresholdKg > enteredKg);
      return { status: 'ready', metric: input.metric, currentPercentile: input.currentPercentile, nextMilestone: next ? { ...next, deltaKg: next.thresholdKg - enteredKg } : null };
    } catch (error) {
      return { status: 'fetch_error', error: error && error.message ? error.message : String(error) };
    }
  }

  function singleLiftKey(event, standard, sex, testedStatus, weightClass) {
    return [event, 'Raw', 'Open', 'recent_10_years', indexKey(standard, sex, testedStatus, weightClass, SINGLE_LIFT_SETTINGS[event].metric)].join('|');
  }

  async function loadSingleLiftData(event) {
    const settings = SINGLE_LIFT_SETTINGS[event];
    const cache = singleLiftStores[event];
    if (cache.indexed) return cache.indexed;
    if (!cache.promise) {
      cache.promise = fetch(settings.url, { cache: 'force-cache' })
        .then((response) => {
          if (!response.ok) throw new Error(`${settings.label} benchmark request failed with ${response.status}`);
          return response.json();
        })
        .then((data) => {
          if (data?.schemaVersion !== '1.0.0' || data.scope?.event !== event
              || data.scope.scoreType !== settings.metric || data.scope.equipment !== 'Raw' || data.scope.ageDivision !== 'Open'
              || !Array.isArray(data.benchmarks)) {
            throw new Error(`Invalid ${settings.label} benchmark dataset.`);
          }
          const index = new Map();
          data.benchmarks.forEach((record) => {
            if (record.event !== event || record.scoreType !== settings.metric || record.equipment !== 'Raw'
                || record.ageDivision !== 'Open' || record.period?.key !== 'recent_10_years') return;
            const key = singleLiftKey(event, record.benchmarkStandard, record.sex, record.testedStatus, record.weightClass?.normalizedValue);
            const list = index.get(key) || [];
            list.push(record);
            index.set(key, list);
          });
          index.forEach((list) => list.sort((a, b) => Number(b.sampleSize) - Number(a.sampleSize)));
          cache.indexed = { index, source: data.source || {}, scope: data.scope, disclaimer: data.disclaimer || '' };
          return cache.indexed;
        })
        .catch((error) => {
          cache.promise = null;
          throw error;
        });
    }
    return cache.promise;
  }

  function findSingleLiftSelection(store, input, event) {
    const standards = comparisonStandards(input.standardKey);
    const sex = SEX_MAP[input.sex] || input.sex;
    let record = null;
    let smallGroup = null;
    for (const status of statusOrder(input.standardKey, input.testedStatus || 'auto')) {
      const candidates = standards.flatMap((standard) =>
        (store.index.get(singleLiftKey(event, standard, sex, status, input.weightClass)) || [])
          .filter((record) => matchesSelectedSource(record, input.standardKey))
      ).sort((a, b) => Number(b.sampleSize) - Number(a.sampleSize));
      record = candidates.find((candidate) => candidate.status === 'ready'
        && Number.isInteger(candidate.sampleSize) && candidate.sampleSize >= 50);
      if (record) break;
      if (!smallGroup) smallGroup = candidates[0] || null;
    }
    return { record, selected: record || smallGroup };
  }

  function hasValidDistribution(record) {
    const points = Array.from({ length: 99 }, (_, index) => record?.percentiles?.[String(index + 1)]);
    return Number.isInteger(record?.sampleSize) && record.sampleSize >= 50
      && points.every((value, index) => Number.isFinite(value) && value > 0 && (index === 0 || value >= points[index - 1]));
  }

  // Uses the same cohort selection as scoring, without needing an entered lift.
  async function getAvailability(input = {}) {
    const event = input.event || 'SBD';
    if (!['SBD', 'B', 'D'].includes(event) || !comparisonStandards(input.standardKey).length || !normalizeClass(input.weightClass)) {
      return { status: 'invalid_input' };
    }
    try {
      const store = event === 'SBD' ? await loadData() : await loadSingleLiftData(event);
      const raw = event === 'SBD'
        ? findRecord(store, input, 'total_kg')
        : findSingleLiftSelection(store, input, event).selected;
      if (!raw && event === 'SBD') return missingSbdContext(store, input);
      const selected = await withCoverage(event, raw, event === 'SBD' ? 'total_kg' : SINGLE_LIFT_SETTINGS[event].metric, store.source);
      const common = { event, source: store.source, match: selected ? matchContext(selected) : null };
      if (!selected) return { ...common, status: 'unavailable' };
      if (Number.isInteger(selected.sampleSize) && selected.sampleSize < 50) {
        return { ...common, status: 'insufficient_data', sampleSize: selected.sampleSize };
      }
      if (!hasValidDistribution(selected)) throw new Error('Invalid benchmark distribution.');
      return { ...common, status: 'ready', sampleSize: selected.sampleSize };
    } catch (_) {
      return { event, status: 'fetch_error' };
    }
  }

  async function getSingleLiftContext(input, event) {
    const settings = SINGLE_LIFT_SETTINGS[event];
    const valueKg = input[settings.valueKey];
    if (input.event !== event || !Number.isFinite(valueKg) || valueKg <= 0) {
      return { status: 'invalid_input', reason: `A positive ${settings.label} result is required.` };
    }
    try {
      const store = await loadSingleLiftData(event);
      const selection = findSingleLiftSelection(store, input, event);
      const selected = await withCoverage(event, selection.selected, settings.metric, store.source);
      const record = selection.record ? selected : null;
      const metadata = selected ? {
        ...matchContext(selected), event, equipment: 'Raw', ageDivision: 'Open', period: selected.period
      } : null;
      const common = { event, source: store.source, disclaimer: store.disclaimer, match: metadata };
      if (!selected) return { ...common, status: 'unavailable', reason: `No matching ${settings.label} cohort is available.` };
      if (!record) {
        const tooSmall = Number.isInteger(selected.sampleSize) && selected.sampleSize < 50;
        return { ...common, status: tooSmall ? 'insufficient_data' : 'unavailable', sampleSize: selected.sampleSize,
          reason: tooSmall ? `Fewer than 50 distinct historical lifter entries match this ${settings.label} cohort.`
            : `A valid ${settings.label} percentile distribution is unavailable.` };
      }
      if (!hasValidDistribution(record)) {
        throw new Error(`${settings.label} percentile thresholds are incomplete or invalid.`);
      }
      const score = scoreContext(valueKg, record);
      const next = score.nextBenchmark;
      return { ...common, status: 'ready', [settings.resultKey]: {
        status: 'ready', valueKg, percentile: score.percentile,
        percentileLabel: score.percentile === 99 ? 'P99+' : score.percentileLabel,
        thresholds: score.thresholds,
        sampleSize: record.sampleSize,
        coverage: record.coverage || null,
        coverageStatus: record.coverageStatus || 'unavailable',
        nextBenchmark: next ? { percentile: next.percentile, thresholdKg: next.threshold,
          gapKg: next.gap, increasePercent: next.gap / valueKg * 100 } : null
      } };
    } catch (error) {
      return { status: 'fetch_error', reason: `${settings.label} benchmark data could not be loaded.`,
        error: error?.message || String(error) };
    }
  }

  function getBenchOnlyContext(input = {}) {
    return getSingleLiftContext(input, 'B');
  }

  function getDeadliftOnlyContext(input = {}) {
    return getSingleLiftContext(input, 'D');
  }

  // Standalone trials retain the standalone scoring cohort, never an SBD cohort.
  async function getSingleLiftScenarioContext(input, event) {
    const settings = SINGLE_LIFT_SETTINGS[event];
    const enteredKg = Number(input.enteredKg);
    const hasTarget = input.targetKg !== undefined && input.targetKg !== null;
    const targetKg = hasTarget ? Number(input.targetKg) : null;
    if (input.metric !== settings.metric || !Number.isFinite(enteredKg) || enteredKg <= 0
        || (hasTarget && (!Number.isFinite(targetKg) || targetKg <= 0))) {
      return { status: 'invalid_input' };
    }
    try {
      const store = await loadSingleLiftData(event);
      const selection = findSingleLiftSelection(store, input, event);
      const record = await withCoverage(event, selection.selected, settings.metric, store.source);
      const common = { event, metric: settings.metric, source: store.source,
        match: record ? matchContext(record) : null };
      if (!record) return { ...common, status: 'unavailable' };
      if (!selection.record) {
        return { ...common, status: Number.isInteger(record.sampleSize) && record.sampleSize < 50
          ? 'insufficient_data' : 'unavailable', sampleSize: record.sampleSize };
      }
      const groupKey = JSON.stringify([event, settings.metric, record.benchmarkStandard,
        record.sourceFederation, record.parentFederation || '', record.sex, record.testedStatus,
        record.weightClass.normalizedValue, record.period?.key, record.period?.startDate,
        record.period?.endDate, store.source.sourceRevision]);
      common.groupKey = groupKey;
      if (input.expectedGroupKey && input.expectedGroupKey !== groupKey) {
        return { ...common, status: 'group_changed' };
      }
      if (!hasValidDistribution(record)) return { ...common, status: 'invalid_data' };
      const next = nextBenchmark(enteredKg, record.percentiles);
      const nextThreshold = next ? { thresholdKg: next.threshold, gapKg: next.gap,
        increasePercent: next.gap / enteredKg * 100, firstPercentile: next.percentile,
        reachedPercentile: percentileFor(next.threshold, record.percentiles) } : null;
      const deltaKg = hasTarget ? targetKg - enteredKg : null;
      if ((nextThreshold && !Number.isFinite(nextThreshold.increasePercent))
          || (hasTarget && (!Number.isFinite(deltaKg) || !Number.isFinite(deltaKg / enteredKg * 100)))) {
        return { ...common, status: 'invalid_input' };
      }
      return { ...common, status: 'ready', baseline: scoreContext(enteredKg, record),
        nextThreshold, projected: hasTarget ? scoreContext(targetKg, record) : null,
        deltaKg, increasePercent: hasTarget ? deltaKg / enteredKg * 100 : null };
    } catch (error) {
      return { event, metric: settings.metric, status: 'fetch_error',
        reason: `${settings.label} scenario data could not be loaded.`, error: error?.message || String(error) };
    }
  }

  // Total scenarios share one benchmark cohort. Individual-lift percentile curves
  // are deliberately not used to infer a Total rank or predict training difficulty.
  function calculateTotalLiftScenarios(input = {}, totalContext) {
    const definitions = [
      { key: 'squat', label: 'Squat', value: input.squatKg },
      { key: 'bench', label: 'Bench press', value: input.benchKg },
      { key: 'deadlift', label: 'Deadlift', value: input.deadliftKg }
    ];
    if (definitions.some(({ value }) => !Number.isFinite(value) || value <= 0)
        || !Number.isFinite(input.incrementKg) || input.incrementKg <= 0) {
      return { status: 'invalid_input' };
    }
    const currentTotalKg = definitions.reduce((sum, lift) => sum + lift.value, 0);
    if (!Number.isFinite(currentTotalKg) || !totalContext || totalContext.status !== 'ready'
        || !Number.isFinite(totalContext.value)
        || Math.abs(totalContext.value - currentTotalKg) > 1e-7) {
      return { status: 'unavailable' };
    }
    const next = totalContext.nextBenchmark;
    if (!next) {
      return { status: totalContext.percentile === 99 ? 'upper_range' : 'unavailable' };
    }
    const percentile = Number(next.percentile);
    const thresholdKg = Number(next.threshold);
    if (!Number.isInteger(percentile) || percentile < 1 || percentile > 99
        || !Number.isFinite(thresholdKg) || thresholdKg <= currentTotalKg) {
      return { status: 'unavailable' };
    }
    const exactGapKg = thresholdKg - currentTotalKg;
    const steps = Math.max(1, Math.ceil((exactGapKg - 1e-9) / input.incrementKg));
    const increaseKg = steps * input.incrementKg;
    const targetTotalKg = currentTotalKg + increaseKg;
    const scenarios = definitions.map((lift) => ({
      key: lift.key,
      label: lift.label,
      currentKg: lift.value,
      targetKg: lift.value + increaseKg,
      increaseKg,
      increasePercent: increaseKg / lift.value * 100
    }));
    if (!Number.isFinite(targetTotalKg) || scenarios.some((lift) =>
      !Number.isFinite(lift.targetKg) || !Number.isFinite(lift.increasePercent))) {
      return { status: 'invalid_input' };
    }
    return {
      status: 'ready',
      percentile,
      currentTotalKg,
      thresholdKg,
      exactGapKg,
      increaseKg,
      targetTotalKg,
      scenarios
    };
  }

  window.benchmarkProvider = {
    comparisonSources: COMPARISON_SOURCES,
    getAvailability,
    getBenchmarkContext,
    getBenchmarkThreshold,
    getLiftBenchmarkContext,
    getLiftScenarioContext,
    getLiftMilestoneContext,
    getBenchOnlyContext,
    getDeadliftOnlyContext,
    calculateTotalLiftScenarios,
    load: loadData,
    loadLiftData
  };
})();
