import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import RemotePhoto from './RemotePhoto';
import { Icon } from '../ui/components';
import { colors, radius, space, type } from '../ui/theme';

/**
 * The photo of a report. Once it is repaired: the finished work first, and the
 * problem as it was one touch away, in the same place so that they compare.
 */
const IssuePhotos = ({ issue }) => {
  const before = issue.photo_url;
  const after = issue.status === 'Resolved' ? issue.resolved_photo_url : null;
  const [showBefore, setShowBefore] = useState(false);
  if (!before && !after) return null;

  const beforeShown = !after || (before && showBefore);
  return (
    <View>
      {beforeShown ? (
        <RemotePhoto
          url={before}
          style={styles.photo}
          testID="issue-photo"
          accessibilityLabel="Photo of the reported problem"
        />
      ) : (
        <RemotePhoto
          url={after}
          style={styles.photo}
          testID="resolution-photo"
          accessibilityLabel="Resolution photo from the city team"
        />
      )}
      {after && before ? (
        <View style={styles.switch} accessibilityRole="tablist">
          {[
            ['Before', true],
            ['After the repair', false],
          ].map(([label, value]) => {
            const selected = Boolean(beforeShown) === value;
            return (
              <Pressable
                key={label}
                onPress={() => setShowBefore(value)}
                style={[styles.option, selected && styles.optionSelected]}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                testID={value ? 'photo-before' : 'photo-after'}
              >
                {!value ? (
                  <Icon
                    name="check-decagram"
                    size={16}
                    color={selected ? colors.success : colors.muted}
                  />
                ) : null}
                <Text style={[type.label, selected && styles.labelSelected]}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {after ? (
        <Text style={[type.caption, styles.caption]}>
          {beforeShown
            ? 'Taken when the problem was reported.'
            : 'Taken by the city team when the work was done.'}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: radius.lg },
  switch: {
    flexDirection: 'row',
    marginTop: space.md,
    padding: 4,
    gap: 4,
    borderRadius: radius.md,
    backgroundColor: '#e8ecf2',
  },
  option: {
    flex: 1,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.sm,
  },
  optionSelected: { backgroundColor: colors.surface },
  labelSelected: { color: colors.ink, fontWeight: '600' },
  caption: { marginTop: space.sm, textAlign: 'center' },
});

export default IssuePhotos;
