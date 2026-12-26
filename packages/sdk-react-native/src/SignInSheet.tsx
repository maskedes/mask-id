import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

export interface MaskIdSignInSheetProps {
  visible: boolean;
  appName?: string;
  name?: string;
  email?: string;
  scopes?: string[];
  onCancel: () => void;
  onAllow: () => void;
}

/**
 * Google-style account/permission sheet for React Native apps.
 * Use it before redirecting to MaskIdClient.getAuthorizationUrl().
 */
export function MaskIdSignInSheet({
  visible,
  appName = 'this app',
  name = 'Your M-ID',
  email = 'one account for every app',
  scopes = ['Your name and profile picture', 'Your email address'],
  onCancel,
  onAllow,
}: MaskIdSignInSheetProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onCancel}
    >
      <Pressable style={styles.backdrop} onPress={onCancel}>
        <Pressable style={styles.sheet} onPress={() => undefined}>
          <View style={styles.handle} />
          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            <Text style={styles.kicker}>CHOOSE AN ACCOUNT</Text>
            <Text style={styles.title}>Continue to {appName}</Text>
            <Text style={styles.subtitle}>{appName} will be able to:</Text>

            <View style={styles.account}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={styles.accountText}>
                <Text style={styles.accountName}>{name}</Text>
                <Text style={styles.accountEmail}>{email}</Text>
              </View>
            </View>

            {scopes.map((scope) => (
              <View key={scope} style={styles.scopeRow}>
                <Text style={styles.scopeCheck}>✓</Text>
                <Text style={styles.scopeText}>{scope}</Text>
              </View>
            ))}

            <Text style={styles.footnote}>
              You can review or revoke access in your M-ID dashboard.
            </Text>

            <View style={styles.actions}>
              <Pressable style={[styles.button, styles.secondary]} onPress={onCancel}>
                <Text style={[styles.buttonText, styles.secondaryText]}>Cancel</Text>
              </Pressable>
              <Pressable style={styles.button} onPress={onAllow}>
                <Text style={styles.buttonText}>Allow</Text>
              </Pressable>
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(15, 18, 25, 0.55)',
  },
  sheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '88%',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 20,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#cbd0da',
    marginTop: 10,
  },
  body: { width: '100%' },
  bodyContent: { paddingHorizontal: 24, paddingBottom: 28 },
  kicker: {
    marginTop: 12,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    color: '#5d6470',
  },
  title: { marginTop: 4, fontSize: 22, fontWeight: '700', color: '#14161a' },
  subtitle: { marginTop: 4, fontSize: 14, color: '#5d6470' },
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    marginTop: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dfe3ea',
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#4f46e5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontWeight: '700', fontSize: 18 },
  accountText: { flex: 1 },
  accountName: { fontWeight: '600', color: '#14161a' },
  accountEmail: { color: '#5d6470', fontSize: 13 },
  scopeRow: { flexDirection: 'row', alignItems: 'center', marginTop: 10 },
  scopeCheck: { color: '#2e7d32', fontWeight: '700', marginRight: 10 },
  scopeText: { color: '#5d6470', fontSize: 14 },
  footnote: { marginTop: 18, fontSize: 12, color: '#5d6470' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 20 },
  button: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 8,
    backgroundColor: '#4f46e5',
  },
  secondary: { backgroundColor: '#eef0f6' },
  buttonText: { color: '#fff', fontWeight: '600' },
  secondaryText: { color: '#14161a' },
});
