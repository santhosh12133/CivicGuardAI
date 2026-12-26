import React, { useCallback, useRef, useState } from 'react';
import {
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useRoute } from '@react-navigation/native';
import api from '../utils/api';
import RemotePhoto from '../components/RemotePhoto';
import { placeLine, supportText } from '../components/IssueCard';
import {
  useCategories,
  categoryLabel,
  CATEGORY_ICONS,
} from '../utils/categories';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  ProgressTrack,
  SectionTitle,
  Skeleton,
  StatusBadge,
  Tag,
} from '../ui/components';
import TopBar from '../ui/TopBar';
import { colors, radius, space, statusInfo, STATUS, type } from '../ui/theme';
import { dateTime, shortDate } from '../ui/time';
import { addressOf, coordinatesOf, referenceOf } from '../utils/report';

const describeUpdate = (update) => {
  if (!update.from_status && update.to_status === 'Open') return 'Reported';
  if (update.to_status === 'Resolved') return 'Marked as resolved';
  if (update.to_status === 'Open') return 'Opened again';
  if (update.to_status)
    return `Status changed to ${statusInfo(update.to_status).label}`;
  if (update.photo_url && !update.note) return 'Photo added';
  return 'Update from the city team';
};

const describeAuthor = (author) => {
  if (!author) return 'CivicFix';
  if (author.is_me) return 'You';
  if (author.role === 'citizen') return 'A resident';
  return author.name ? `${author.name}, city team` : 'City team';
};

const openInMaps = ({ latitude, longitude }) =>
  Linking.openURL(
    `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`
  );

// When each step of the progress track was reached, from the timeline.
const stepDates = (issue) => {
  const reachedAt = (status) =>
    issue.updates?.find((update) => update.to_status === status)?.created_at;
  return [
    shortDate(issue.created_at || issue.createdAt),
    shortDate(reachedAt('In Progress')),
    shortDate(
      reachedAt('Resolved') ||
        (issue.status === 'Resolved' ? issue.updated_at : null)
    ),
  ];
};

const LoadingDetail = () => (
  <View style={styles.content}>
    <Skeleton style={styles.photoSkeleton} />
    <Skeleton
      style={{ width: 110, height: 24, borderRadius: 12, marginTop: space.lg }}
    />
    <Skeleton style={{ width: '85%', height: 26, marginTop: space.md }} />
    <Skeleton
      style={{
        width: '100%',
        height: 96,
        marginTop: space.lg,
        borderRadius: radius.lg,
      }}
    />
  </View>
);

/**
 * "I see this too": backs this report instead of filing the same problem again.
 * The number changes at once and is corrected by the server's answer.
 */
const SupportCard = ({ issue, onChange }) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const supported = Boolean(issue.supported_by_me);
  const count = issue.support_count || 0;
  const canSupport = !issue.is_mine && issue.status !== 'Resolved';
  if (!canSupport && !count) return null;

  const toggle = async () => {
    const before = { supported_by_me: supported, support_count: count };
    try {
      setSaving(true);
      setError(null);
      onChange({
        supported_by_me: !supported,
        support_count: Math.max(0, count + (supported ? -1 : 1)),
      });
      const { data } = await api.request({
        method: supported ? 'delete' : 'post',
        url: `/api/issues/${issue.id}/support`,
      });
      onChange(data);
    } catch (err) {
      onChange(before);
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card style={styles.section}>
      <View style={styles.supportRow}>
        <Icon
          name="account-multiple-outline"
          size={22}
          color={colors.ink2}
          style={styles.supportIcon}
        />
        <View style={styles.supportText}>
          <Text style={type.bodyStrong} testID="support-count">
            {count ? supportText(count) : 'Do you see this too?'}
          </Text>
          <Text style={type.caption}>
            {issue.is_mine
              ? 'They get the same updates as you.'
              : supported
                ? 'You will be told when something changes.'
                : 'Add your support instead of reporting it again.'}
          </Text>
        </View>
      </View>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {canSupport ? (
        <Button
          variant={supported ? 'secondary' : 'primary'}
          compact
          icon={supported ? 'check' : 'hand-back-right-outline'}
          title={supported ? 'You see this too' : 'I see this too'}
          onPress={toggle}
          disabled={saving}
          testID="support-button"
        />
      ) : null}
    </Card>
  );
};

/**
 * "Is it really fixed?", for the people who reported or support a repaired
 * problem. A "no" sends the city team to look again.
 */
const RepairAnswerCard = ({ issue, onChange }) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const answer = issue.my_repair_answer;

  const send = async (fixed) => {
    if (fixed === answer) return;
    try {
      setSaving(true);
      setError(null);
      const { data } = await api.post(`/api/issues/${issue.id}/repair-answer`, {
        fixed,
      });
      onChange(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const reply =
    answer === true
      ? 'Thank you. The city team will also check it 30 and 90 days after the repair.'
      : answer === false
        ? 'Thank you. The city team has been asked to look again.'
        : 'You know the place. Your answer helps the city check its work.';

  return (
    <Card style={styles.section}>
      <Text style={type.heading}>Is it really fixed?</Text>
      <Text style={[type.caption, styles.answerText]} testID="repair-reply">
        {reply}
      </Text>
      {error ? (
        <Banner tone="error" style={styles.answerError}>
          {error}
        </Banner>
      ) : null}
      <View style={styles.answerButtons}>
        <Button
          compact
          variant={answer === true ? 'primary' : 'secondary'}
          icon={answer === true ? 'check' : 'thumb-up-outline'}
          title="Yes, it is fixed"
          onPress={() => send(true)}
          disabled={saving}
          style={styles.answerButton}
          testID="repair-yes"
        />
        <Button
          compact
          variant={answer === false ? 'primary' : 'secondary'}
          icon={answer === false ? 'check' : 'alert-outline'}
          title="No, still there"
          onPress={() => send(false)}
          disabled={saving}
          style={styles.answerButton}
          testID="repair-no"
        />
      </View>
    </Card>
  );
};

const IssueDetailScreen = ({ navigation }) => {
  const categories = useCategories();
  const route = useRoute();
  const { issueId } = route.params || {};
  const [issue, setIssue] = useState(null);
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const loaded = useRef(false);

  // Loads the issue; later loads keep the current screen until the new data arrives.
  const fetchIssueDetails = useCallback(async () => {
    try {
      const { data } = await api.get(`/api/issues/${issueId}`);
      setIssue(data.issue || data);
      setError(null);
      loaded.current = true;
    } catch (err) {
      if (!loaded.current)
        setError(err.message || 'Could not load this report.');
    } finally {
      setRefreshing(false);
    }
  }, [issueId]);

  // Reload every time the screen is shown, so a status change or a resolution
  // photo from the city team appears without restarting the app.
  useFocusEffect(
    useCallback(() => {
      fetchIssueDetails();
    }, [fetchIssueDetails])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchIssueDetails();
  };

  const goBack = () => navigation.goBack();

  if (error && !issue) {
    return (
      <View style={styles.screen}>
        <TopBar
          onBack={goBack}
          title="Report details"
          backTestID="detail-back"
        />
        <EmptyState
          icon="alert-circle-outline"
          title="Could not load this report"
          body={error}
          action={
            <Button
              variant="secondary"
              title="Try again"
              icon="refresh"
              onPress={() => {
                setError(null);
                fetchIssueDetails();
              }}
            />
          }
        />
      </View>
    );
  }

  if (!issue) {
    return (
      <View style={styles.screen}>
        <TopBar
          onBack={goBack}
          title="Report details"
          backTestID="detail-back"
        />
        <LoadingDetail />
      </View>
    );
  }

  const icon = CATEGORY_ICONS[issue.category] || CATEGORY_ICONS.other;
  const resolvedPhoto = issue.status === 'Resolved' && issue.resolved_photo_url;
  const updates = Array.isArray(issue.updates) ? issue.updates : [];

  return (
    <View style={styles.screen}>
      <TopBar onBack={goBack} title="Report details" backTestID="detail-back" />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[colors.brand]}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {issue.photo_url ? (
          <RemotePhoto
            url={issue.photo_url}
            style={styles.photo}
            testID="issue-photo"
            accessibilityLabel="Photo of the reported problem"
          />
        ) : null}

        <View style={styles.tags}>
          <StatusBadge status={issue.status} />
          <Tag icon={icon}>{categoryLabel(categories, issue.category)}</Tag>
          {issue.is_mine ? (
            <Tag tone="brand" icon="account-outline">
              Your report
            </Tag>
          ) : null}
        </View>
        <Text style={[type.title, styles.title]} testID="issue-detail">
          {issue.title}
        </Text>
        <Text style={[type.caption, styles.reference]} testID="report-number">
          Report number{' '}
          <Text style={styles.referenceNumber} selectable>
            {referenceOf(issue)}
          </Text>
        </Text>

        <Card style={styles.section}>
          <SectionTitle>Progress</SectionTitle>
          <ProgressTrack status={issue.status} dates={stepDates(issue)} />
        </Card>

        {resolvedPhoto ? (
          <Card style={[styles.section, styles.resolvedCard]}>
            <View style={styles.resolvedHead}>
              <Icon
                name="check-decagram"
                size={20}
                color={STATUS.Resolved.color}
              />
              <Text style={[type.heading, { color: STATUS.Resolved.text }]}>
                Resolution photo
              </Text>
            </View>
            <Text style={[type.caption, styles.resolvedCaption]}>
              Taken by the city team when the work was done.
            </Text>
            <RemotePhoto
              url={issue.resolved_photo_url}
              style={styles.resolvedPhoto}
              resizeMode="cover"
              testID="resolution-photo"
              accessibilityLabel="Resolution photo from the city team"
            />
          </Card>
        ) : null}

        {issue.can_confirm_repair ? (
          <RepairAnswerCard
            issue={issue}
            onChange={(change) =>
              setIssue((current) => ({ ...current, ...change }))
            }
          />
        ) : null}

        {issue.needs_review && issue.status !== 'Resolved' ? (
          <Banner tone="info" style={styles.section}>
            The city team is checking the photo and location before acting on
            this report.
          </Banner>
        ) : null}

        <SupportCard
          issue={issue}
          onChange={(change) =>
            setIssue((current) => ({ ...current, ...change }))
          }
        />

        {issue.description ? (
          <Card style={styles.section}>
            <SectionTitle>Description</SectionTitle>
            <Text style={type.body}>{issue.description}</Text>
          </Card>
        ) : null}

        <Card style={styles.section}>
          <SectionTitle>Location</SectionTitle>
          <View style={styles.placeRow}>
            <View style={styles.placeIcon}>
              <Icon name="map-marker" size={20} color={colors.brand} />
            </View>
            <View style={styles.placeText}>
              <Text style={type.bodyStrong}>{placeLine(issue)}</Text>
              {addressOf(issue) ? (
                <Text style={type.caption}>{coordinatesOf(issue)}</Text>
              ) : null}
            </View>
          </View>
          <Button
            variant="secondary"
            compact
            icon="map-outline"
            title="Open in Maps"
            onPress={() => openInMaps(issue)}
            style={styles.mapButton}
          />
        </Card>

        {updates.length ? (
          <Card style={styles.section}>
            <SectionTitle>Updates</SectionTitle>
            {updates.map((update, index) => {
              const last = index === updates.length - 1;
              return (
                <View key={update.id} style={styles.timelineItem}>
                  <View style={styles.timelineRail}>
                    <View
                      style={[
                        styles.timelineDot,
                        {
                          backgroundColor: update.to_status
                            ? statusInfo(update.to_status).color
                            : colors.faint,
                        },
                      ]}
                    />
                    {!last ? <View style={styles.timelineLine} /> : null}
                  </View>
                  <View
                    style={[
                      styles.timelineBody,
                      !last && styles.timelineBodySpaced,
                    ]}
                  >
                    <Text style={type.bodyStrong}>
                      {describeUpdate(update)}
                    </Text>
                    {update.note ? (
                      <Text style={type.body}>{update.note}</Text>
                    ) : null}
                    {update.photo_url ? (
                      <RemotePhoto
                        url={update.photo_url}
                        style={styles.timelinePhoto}
                        accessibilityLabel="Photo added to this update"
                      />
                    ) : null}
                    <Text style={type.caption}>
                      {dateTime(update.created_at)},{' '}
                      {describeAuthor(update.author)}
                    </Text>
                  </View>
                </View>
              );
            })}
          </Card>
        ) : null}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  reference: { marginTop: space.xs },
  referenceNumber: { color: colors.ink2, fontWeight: '600' },
  screen: { flex: 1, backgroundColor: colors.background },
  content: {
    padding: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xxxl,
  },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: radius.lg },
  photoSkeleton: { width: '100%', aspectRatio: 4 / 3, borderRadius: radius.lg },

  tags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    marginTop: space.lg,
  },
  title: { marginTop: space.md },
  section: { marginTop: space.lg },

  resolvedCard: { borderColor: '#bbf7d0', backgroundColor: '#f7fdf9' },
  resolvedHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  resolvedCaption: { marginTop: 2, marginBottom: space.md },
  resolvedPhoto: { width: '100%', aspectRatio: 4 / 3, borderRadius: radius.md },

  answerText: { marginTop: 2 },
  answerError: { marginTop: space.md },
  answerButtons: {
    flexDirection: 'row',
    gap: space.sm,
    marginTop: space.md,
  },
  answerButton: { flex: 1 },

  supportRow: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'center',
    marginBottom: space.md,
  },
  supportIcon: { width: 24 },
  supportText: { flex: 1, gap: 2 },

  placeRow: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  placeIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeText: { flex: 1, gap: 2 },
  mapButton: { marginTop: space.md },

  timelineItem: { flexDirection: 'row', gap: space.md },
  timelineRail: { width: 12, alignItems: 'center' },
  timelineDot: { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
  timelineLine: {
    flex: 1,
    width: 2,
    backgroundColor: colors.line,
    marginTop: 4,
  },
  timelineBody: { flex: 1, gap: 4 },
  timelineBodySpaced: { paddingBottom: space.lg },
  timelinePhoto: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: radius.md,
    marginTop: 4,
  },
});

export default IssueDetailScreen;
