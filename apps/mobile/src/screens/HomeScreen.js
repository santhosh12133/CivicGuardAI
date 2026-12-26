import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import IssueCard from '../components/IssueCard';
import BellButton from '../components/BellButton';
import DemoNotice from '../components/DemoNotice';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useCategories, CATEGORY_ICONS } from '../utils/categories';
import {
  Avatar,
  Banner,
  Button,
  EmptyState,
  Icon,
  ScreenHeader,
  Skeleton,
  StatusBarBackdrop,
} from '../ui/components';
import { colors, radius, space, STATUS, type } from '../ui/theme';

const STATUS_FILTERS = ['All', 'Open', 'In Progress', 'Resolved'];

const PAGE = 20;
// The most the server gives in one answer.
const MAX_PAGE = 100;

const SORTS = [
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'supported', label: 'Most supported' },
];

/** A filter pill; selected pills are filled. */
const Pill = ({ label, count, icon, selected, onPress, testID, dot }) => (
  <Pressable
    onPress={onPress}
    testID={testID}
    accessibilityRole="button"
    accessibilityState={{ selected }}
    android_ripple={{ color: 'rgba(15,23,42,0.06)', borderless: false }}
    style={[styles.pill, selected && styles.pillSelected]}
  >
    {dot ? (
      <View
        style={[
          styles.pillDot,
          { backgroundColor: selected ? '#ffffff' : dot },
        ]}
      />
    ) : null}
    {icon ? (
      <Icon name={icon} size={16} color={selected ? '#ffffff' : colors.ink2} />
    ) : null}
    <Text style={[styles.pillText, selected && styles.pillTextSelected]}>
      {label}
    </Text>
    {count !== undefined ? (
      <Text style={[styles.pillCount, selected && styles.pillCountSelected]}>
        {count}
      </Text>
    ) : null}
  </Pressable>
);

const LoadingList = () => (
  <View style={styles.skeletons}>
    {[0, 1].map((key) => (
      <View key={key} style={styles.skeletonCard}>
        <Skeleton style={styles.skeletonPhoto} />
        <View style={styles.skeletonBody}>
          <Skeleton style={{ width: 90, height: 20, borderRadius: 10 }} />
          <Skeleton style={{ width: '80%', height: 18 }} />
          <Skeleton style={{ width: '95%', height: 14 }} />
          <Skeleton style={{ width: '60%', height: 14 }} />
        </View>
      </View>
    ))}
  </View>
);

const reportsMade = (count) =>
  count === undefined
    ? 'Reports you have made'
    : `${count} report${count === 1 ? '' : 's'} you have made`;

// Lists all reports, or with `mine` only the signed-in citizen's own
// ("My reports" tab).
const HomeScreen = ({ navigation, mine = false }) => {
  const { user } = useAuth();
  const categories = useCategories();
  const [issues, setIssues] = useState([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState(null);
  const [made, setMade] = useState(undefined);
  const [loaded, setLoaded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [statusFilter, setStatusFilter] = useState('All');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [sort, setSort] = useState(SORTS[0]);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');

  // Search once typing pauses, not on every letter.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  // Answers can arrive out of order; only the latest request may fill the list.
  const latest = useRef(0);
  const shown = useRef(0);
  useEffect(() => {
    shown.current = issues.length;
  }, [issues]);

  const params = useCallback(
    () => ({
      ...(mine && { mine: 'true' }),
      ...(categoryFilter !== 'all' && { category: categoryFilter }),
      ...(query && { q: query }),
    }),
    [mine, categoryFilter, query]
  );
  const listParams = useCallback(
    () => ({
      ...params(),
      ...(statusFilter !== 'All' && { status: statusFilter }),
      sort: sort.id,
    }),
    [params, statusFilter, sort]
  );

  const unfiltered =
    statusFilter === 'All' && categoryFilter === 'all' && !query;

  // Loads the list from the top. `keep` asks for as many as are shown now, so
  // that coming back from a report doesn't lose the place in the list.
  const fetchIssues = useCallback(
    async ({ keep = false } = {}) => {
      latest.current += 1;
      const request = latest.current;
      const limit = keep
        ? Math.min(MAX_PAGE, Math.max(PAGE, shown.current))
        : PAGE;
      try {
        setError(null);
        // The numbers on the status buttons are nice to have: without them the
        // list still works.
        api
          .get('/api/issues/counts', { params: params() })
          .then(({ data }) => {
            if (request === latest.current) setCounts(data);
          })
          .catch(() => {});
        const { data, headers } = await api.get('/api/issues', {
          params: { ...listParams(), limit },
        });
        if (request !== latest.current) return;
        const list = Array.isArray(data) ? data : [];
        setIssues(list);
        const matching = Number(headers['x-total-count'] || list.length);
        setTotal(matching);
        // The heading of "My reports" is about all of them, whatever the filters.
        if (unfiltered) setMade(matching);
      } catch (err) {
        if (request === latest.current) setError(err.message);
      } finally {
        if (request === latest.current) {
          setLoaded(true);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [params, listParams, unfiltered]
  );

  const loadMore = async () => {
    if (loadingMore || !loaded || error || issues.length >= total) return;
    const request = latest.current;
    try {
      setLoadingMore(true);
      const { data } = await api.get('/api/issues', {
        params: { ...listParams(), limit: PAGE, offset: issues.length },
      });
      if (request !== latest.current) return;
      // A report added meanwhile moves the others along by one: skip repeats.
      const seen = new Set(issues.map((issue) => issue.id));
      const more = data.filter((issue) => !seen.has(issue.id));
      setIssues([...issues, ...more]);
      if (!data.length) setTotal(issues.length);
    } catch {
      // Scrolling again retries.
    } finally {
      if (request === latest.current) setLoadingMore(false);
    }
  };

  // Reload whenever the tab is shown, so new reports and status changes
  // appear, and whenever a filter changes.
  const lastFetch = useRef(null);
  useFocusEffect(
    useCallback(() => {
      const keep = lastFetch.current === fetchIssues;
      lastFetch.current = fetchIssues;
      fetchIssues({ keep });
    }, [fetchIssues])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchIssues();
  };

  const countFor = (status) =>
    counts
      ? status === 'All'
        ? counts.total
        : counts.byStatus[status] || 0
      : undefined;

  const filtering = !unfiltered;
  const visible = issues;
  const firstName = user?.name?.split(' ')[0] || 'there';

  const header = (
    <View>
      <ScreenHeader
        title={mine ? 'My reports' : `Hello, ${firstName}`}
        subtitle={
          mine
            ? loaded
              ? reportsMade(made)
              : 'Reports you have made'
            : 'Problems reported in your community'
        }
        right={
          mine ? null : (
            <View style={styles.headerButtons}>
              <BellButton />
              <Pressable
                onPress={() => navigation.navigate('Profile')}
                accessibilityLabel="Your profile"
                hitSlop={6}
              >
                <Avatar name={user?.name} size={42} />
              </Pressable>
            </View>
          )
        }
      />

      <DemoNotice style={styles.demo} />

      {mine ? null : (
        <View style={styles.search}>
          <Icon name="magnify" size={20} color={colors.muted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search street, problem or number"
            placeholderTextColor={colors.muted}
            style={styles.searchInput}
            returnKeyType="search"
            maxLength={100}
            accessibilityLabel="Search reports"
            testID="search"
          />
          {search ? (
            <Pressable
              onPress={() => setSearch('')}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              testID="search-clear"
            >
              <Icon name="close-circle" size={18} color={colors.faint} />
            </Pressable>
          ) : null}
        </View>
      )}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.pillRow}
      >
        {STATUS_FILTERS.map((status) => (
          <Pill
            key={status}
            label={status === 'All' ? 'All' : STATUS[status].label}
            count={countFor(status)}
            dot={status === 'All' ? null : STATUS[status].color}
            selected={statusFilter === status}
            onPress={() => setStatusFilter(status)}
            testID={`filter-status-${status.toLowerCase().replace(' ', '-')}`}
          />
        ))}
      </ScrollView>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.pillRow, styles.categoryRow]}
      >
        {[{ id: 'all', label: 'All categories' }, ...categories].map(
          (category) => (
            <Pill
              key={category.id}
              label={category.label}
              icon={
                category.id === 'all'
                  ? 'shape-outline'
                  : CATEGORY_ICONS[category.id]
              }
              selected={categoryFilter === category.id}
              onPress={() => setCategoryFilter(category.id)}
              testID={`filter-category-${category.id}`}
            />
          )
        )}
      </ScrollView>

      {loaded && !error && visible.length ? (
        <View style={styles.resultsRow}>
          <Text style={type.caption}>
            {total} {total === 1 ? 'report' : 'reports'}
          </Text>
          <Pressable
            onPress={() =>
              setSort(SORTS[(SORTS.indexOf(sort) + 1) % SORTS.length])
            }
            style={styles.sort}
            hitSlop={8}
            accessibilityRole="button"
            testID="sort-toggle"
          >
            <Icon name="swap-vertical" size={16} color={colors.ink2} />
            <Text style={styles.sortText}>{sort.label}</Text>
          </Pressable>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBox}>
          <Banner tone="error">{`Could not load reports. ${error}`}</Banner>
          <Button
            variant="secondary"
            title="Try again"
            icon="refresh"
            onPress={onRefresh}
            compact
          />
        </View>
      ) : null}
    </View>
  );

  const empty = !loaded ? (
    <LoadingList />
  ) : error ? null : filtering ? (
    <EmptyState
      icon="filter-variant-remove"
      title="No reports match these filters"
      body={
        query
          ? 'Try fewer or different words, or clear the filters.'
          : 'Try another status or category.'
      }
      action={
        <Button
          variant="secondary"
          title="Clear filters"
          onPress={() => {
            setStatusFilter('All');
            setCategoryFilter('all');
            setSearch('');
            setQuery('');
          }}
        />
      }
    />
  ) : mine ? (
    <EmptyState
      icon="file-document-outline"
      title="You haven't reported anything yet."
      body="When you report a problem, you can follow it here until it is fixed."
      action={
        <Button
          title="Report a problem"
          icon="camera-outline"
          onPress={() => navigation.navigate('Report')}
        />
      }
    />
  ) : (
    <EmptyState
      icon="map-marker-check-outline"
      title="No reports yet"
      body="Problems reported in your area will appear here."
    />
  );

  return (
    <View style={styles.screen}>
      <FlatList
        data={loaded && !error ? visible : []}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.cardWrap}>
            <IssueCard
              issue={item}
              onPress={() =>
                navigation.navigate('IssueDetail', { issueId: item.id })
              }
            />
          </View>
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={
          loadingMore ? (
            <ActivityIndicator color={colors.brand} style={styles.more} />
          ) : null
        }
        onEndReached={loadMore}
        onEndReachedThreshold={0.6}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[colors.brand]}
          />
        }
        showsVerticalScrollIndicator={false}
      />
      <StatusBarBackdrop />
    </View>
  );
};

const styles = StyleSheet.create({
  demo: { marginHorizontal: space.lg, marginBottom: space.md },
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingBottom: space.xxl },
  cardWrap: { paddingHorizontal: space.lg },
  more: { paddingVertical: space.lg },

  headerButtons: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 46,
    marginHorizontal: space.lg,
    marginBottom: space.md,
    paddingHorizontal: space.md + 2,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  searchInput: { flex: 1, fontSize: 15, color: colors.ink, paddingVertical: 0 },

  pillRow: { paddingHorizontal: space.lg, gap: space.sm, paddingTop: space.xs },
  categoryRow: { paddingTop: space.sm + 2 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  pillSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  pillDot: { width: 8, height: 8, borderRadius: 4 },
  pillText: { fontSize: 14, fontWeight: '500', color: colors.ink2 },
  pillTextSelected: { color: '#ffffff' },
  pillCount: { fontSize: 13, fontWeight: '600', color: colors.faint },
  pillCountSelected: { color: 'rgba(255,255,255,0.7)' },

  resultsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.xl,
    paddingTop: space.lg + 2,
    paddingBottom: space.md,
  },
  sort: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  sortText: { fontSize: 13, fontWeight: '600', color: colors.ink2 },

  errorBox: {
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    gap: space.md,
  },

  skeletons: {
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    gap: space.md + 2,
  },
  skeletonCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  skeletonPhoto: { width: '100%', aspectRatio: 16 / 9, borderRadius: 0 },
  skeletonBody: { padding: space.lg, gap: space.md },
});

export default HomeScreen;

export const MyReportsScreen = (props) => <HomeScreen {...props} mine />;
