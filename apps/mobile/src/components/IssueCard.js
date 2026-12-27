import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import RemotePhoto from './RemotePhoto';
import {
  useCategories,
  categoryLabel,
  CATEGORY_ICONS,
} from '../utils/categories';
import { Icon, PressableScale, StatusBadge, Tag } from '../ui/components';
import { colors, radius, space, type } from '../ui/theme';
import { timeAgo } from '../ui/time';
import { addressOf, coordinatesOf } from '../utils/report';

export const placeLine = (issue) => addressOf(issue) || coordinatesOf(issue);

export const supportText = (count) =>
  count === 1 ? '1 more person sees this' : `${count} more people see this`;

const IssueCard = ({ issue, onPress }) => {
  const categories = useCategories();
  // A resolved issue shows the city team's photo of the fix.
  const showsFix =
    issue.status === 'Resolved' && Boolean(issue.resolved_photo_url);
  const photo = showsFix ? issue.resolved_photo_url : issue.photo_url;
  // A photo that will not load falls back to the category's symbol.
  const [photoFailed, setPhotoFailed] = useState(false);
  useEffect(() => setPhotoFailed(false), [photo]);
  const icon = CATEGORY_ICONS[issue.category] || CATEGORY_ICONS.other;

  return (
    <PressableScale
      onPress={onPress}
      testID={`issue-card-${issue.id}`}
      style={styles.card}
      accessibilityLabel={issue.title}
    >
      <View style={styles.row}>
        <View>
          {photo && !photoFailed ? (
            <RemotePhoto
              url={photo}
              style={styles.photo}
              compact
              thumb
              onFailed={() => setPhotoFailed(true)}
              accessibilityLabel={
                showsFix
                  ? 'Photo of the fix from the city team'
                  : 'Photo of the reported problem'
              }
            />
          ) : (
            <View style={[styles.photo, styles.noPhoto]}>
              <Icon name={icon} size={30} color={colors.muted} />
            </View>
          )}
          {showsFix ? (
            <View style={styles.fixMark}>
              <Icon name="check" size={14} color="#ffffff" />
            </View>
          ) : null}
        </View>

        <View style={styles.body}>
          <View style={styles.metaRow}>
            <StatusBadge status={issue.status} />
            <Text style={type.micro}>
              {timeAgo(issue.created_at || issue.createdAt)}
            </Text>
          </View>
          <Text style={styles.title} numberOfLines={2}>
            {issue.title}
          </Text>
          <Text style={type.caption} numberOfLines={1}>
            {categoryLabel(categories, issue.category)}
          </Text>
          <View style={styles.place}>
            <Icon name="map-marker-outline" size={14} color={colors.muted} />
            <Text style={[type.caption, styles.placeText]} numberOfLines={1}>
              {placeLine(issue)}
            </Text>
          </View>
        </View>
      </View>

      {issue.is_mine || issue.support_count > 0 || showsFix ? (
        <View style={styles.footer}>
          {issue.is_mine ? (
            <Tag tone="brand" icon="account-outline">
              Your report
            </Tag>
          ) : null}
          {showsFix ? (
            <Tag icon="image-multiple-outline">
              {issue.photo_url ? 'See before and after' : 'Photo after the fix'}
            </Tag>
          ) : null}
          {issue.support_count > 0 ? (
            <Tag icon="account-multiple-outline">
              {supportText(issue.support_count)}
            </Tag>
          ) : null}
        </View>
      ) : null}
    </PressableScale>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space.md,
    marginBottom: space.md,
  },
  row: { flexDirection: 'row', gap: space.md },
  photo: { width: 96, height: 96, borderRadius: radius.md },
  noPhoto: {
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fixMark: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.success,
    borderWidth: 1.5,
    borderColor: '#ffffff',
  },
  body: { flex: 1, minWidth: 0, gap: 2 },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  title: { ...type.bodyStrong, fontSize: 16 },
  place: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  placeText: { flex: 1 },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    marginTop: space.md,
  },
});

export default IssueCard;
