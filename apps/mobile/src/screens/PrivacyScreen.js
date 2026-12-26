import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Card, Icon, SectionTitle } from '../ui/components';
import TopBar from '../ui/TopBar';
import { colors, space, type } from '../ui/theme';

// What CivicFix does with a person's data, in their words. The full list is in
// docs/security/privacy.md: change both together.
const SECTIONS = [
  {
    title: 'Everyone can see',
    points: [
      [
        'map-marker-outline',
        'What you report: title, description, photo and place.',
      ],
      [
        'account-multiple-outline',
        'How many people see the same problem, not who.',
      ],
      ['clipboard-text-outline', 'What the city team does about it.'],
    ],
  },
  {
    title: 'Only the city team can see',
    points: [
      [
        'account-outline',
        'Your name and email, so that they can ask you about a report.',
      ],
      [
        'camera-outline',
        'When your photo was taken and how close to the place. The phone model and other hidden details are removed before the photo is stored.',
      ],
    ],
  },
  {
    title: 'You decide',
    points: [
      [
        'download-outline',
        'Download everything stored about you, from Profile.',
      ],
      [
        'account-remove-outline',
        'Delete your account at any time. Your name is removed from your reports.',
      ],
      [
        'crosshairs-gps',
        'Your location is read when you send a report or look for reports nearby, never in the background.',
      ],
    ],
  },
];

const PrivacyScreen = ({ navigation }) => (
  <View style={styles.screen}>
    <TopBar title="Your data" onBack={() => navigation.goBack()} />
    <ScrollView contentContainerStyle={styles.content}>
      {SECTIONS.map((section) => (
        <Card key={section.title}>
          <SectionTitle>{section.title}</SectionTitle>
          <View style={styles.points}>
            {section.points.map(([icon, text]) => (
              <View key={text} style={styles.point}>
                <Icon name={icon} size={20} color={colors.brand} />
                <Text style={[type.body, styles.pointText]}>{text}</Text>
              </View>
            ))}
          </View>
        </Card>
      ))}
      <Text style={[type.caption, styles.note]}>
        Please don&apos;t photograph people or number plates up close. The photo
        should show the problem.
      </Text>
    </ScrollView>
  </View>
);

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxxl },
  points: { gap: space.md },
  point: { flexDirection: 'row', gap: space.md },
  pointText: { flex: 1 },
  note: { paddingHorizontal: space.xs },
});

export default PrivacyScreen;
