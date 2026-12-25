import React, { useCallback, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import api from '../utils/api';
import { useNotifications } from '../context/NotificationsContext';
import {
  Banner,
  Button,
  EmptyState,
  Icon,
  IconButton,
  Skeleton,
} from '../ui/components';
import TopBar from '../ui/TopBar';
import { colors, radius, space, statusInfo, type } from '../ui/theme';
import { timeAgo } from '../ui/time';

const PAGE = 30;

const Row = ({ item, onPress }) => {
  const look = statusInfo(item.issue.status);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${item.read ? '' : 'Unread. '}${item.title}. ${item.body || ''}`}
      android_ripple={{ color: 'rgba(15,23,42,0.06)' }}
      style={[styles.row, !item.read && styles.rowUnread]}
      testID="notification"
    >
      <View style={[styles.icon, { backgroundColor: look.soft }]}>
        <Icon
          name={
            item.type === 'status' ? 'progress-check' : 'message-text-outline'
          }
          size={20}
          color={look.text}
        />
      </View>
      <View style={styles.text}>
        <Text style={item.read ? type.body : type.bodyStrong}>
          {item.title}
        </Text>
        {item.body ? (
          <Text style={type.caption} numberOfLines={3}>
            {item.body}
          </Text>
        ) : null}
        <Text style={type.micro}>{timeAgo(item.created_at)}</Text>
      </View>
      {!item.read ? <View style={styles.dot} /> : null}
    </Pressable>
  );
};

const NotificationsScreen = ({ navigation }) => {
  const { unread, setUnread } = useNotifications();
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const total = useRef(0);
  const loadingMore = useRef(false);

  const load = useCallback(async () => {
    try {
      const { data, headers } = await api.get('/api/notifications', {
        params: { limit: PAGE },
      });
      total.current = Number(headers['x-total-count'] || data.items.length);
      setItems(data.items);
      setUnread(data.unread);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setRefreshing(false);
    }
  }, [setUnread]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const loadMore = async () => {
    if (loadingMore.current || !items || items.length >= total.current) return;
    loadingMore.current = true;
    try {
      const { data } = await api.get('/api/notifications', {
        params: { limit: PAGE, offset: items.length },
      });
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...data.items.filter((item) => !seen.has(item.id))];
      });
    } catch {
      // Scrolling again retries.
    } finally {
      loadingMore.current = false;
    }
  };

  const markRead = async (ids) => {
    const { data } = await api.post(
      '/api/notifications/read',
      ids ? { ids } : {}
    );
    setUnread(data.unread);
  };

  const open = (item) => {
    if (!item.read) markRead([item.id]).catch(() => {});
    navigation.navigate('IssueDetail', { issueId: item.issue.id });
  };

  const readAll = async () => {
    try {
      await markRead();
      setItems((current) => current.map((item) => ({ ...item, read: true })));
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <View style={styles.screen}>
      <TopBar
        title="Notifications"
        onBack={() => navigation.goBack()}
        backTestID="notifications-back"
        right={
          unread ? (
            <IconButton
              icon="check-all"
              onPress={readAll}
              accessibilityLabel="Mark all as read"
              testID="read-all"
            />
          ) : null
        }
      />
      <FlatList
        data={items || []}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <Row item={item} onPress={() => open(item)} />
        )}
        contentContainerStyle={styles.list}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            colors={[colors.brand]}
          />
        }
        ListHeaderComponent={
          error ? (
            <View style={styles.error}>
              <Banner tone="error">{`Could not load notifications. ${error}`}</Banner>
              <Button
                variant="secondary"
                compact
                icon="refresh"
                title="Try again"
                onPress={load}
              />
            </View>
          ) : null
        }
        ListEmptyComponent={
          items ? (
            <EmptyState
              icon="bell-outline"
              title="Nothing new"
              body="You will hear here when the city team works on a report you made or support."
            />
          ) : error ? null : (
            <View style={styles.loading}>
              {[0, 1, 2].map((key) => (
                <Skeleton key={key} style={styles.skeleton} />
              ))}
            </View>
          )
        }
      />
    </View>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { padding: space.lg, gap: space.sm, paddingBottom: space.xxxl },
  row: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  rowUnread: { borderColor: colors.brandLine, backgroundColor: '#f8faff' },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: 3 },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginTop: 7,
    backgroundColor: colors.brand,
  },
  error: { gap: space.md, marginBottom: space.md },
  loading: { gap: space.sm },
  skeleton: { height: 92, borderRadius: radius.lg },
});

export default NotificationsScreen;
