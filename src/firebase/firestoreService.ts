import { doc, getDoc, setDoc } from 'firebase/firestore';
import type { UserProfile } from '../types';
import { db, handleFirestoreError, OperationType } from './config';

export async function loadUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return snap.data() as UserProfile;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveUserProfile(profile: UserProfile): Promise<void> {
  const path = `users/${profile.uid}`;
  const payload = {
    uid: profile.uid,
    nickname: (profile.nickname.trim() || 'Player').slice(0, 40),
    targetElo: Math.max(400, Math.min(3500, Math.round(profile.targetElo))),
    chessComUsername: profile.chessComUsername.slice(0, 40),
    lichessUsername: profile.lichessUsername.slice(0, 40),
    preferredModel:
      profile.preferredModel.trim().length >= 3
        ? profile.preferredModel.trim().slice(0, 80)
        : 'gemini-3.8-flash',
    boardTheme: profile.boardTheme,
    hasGeminiKey: Boolean(profile.hasGeminiKey),
    createdAt: profile.createdAt,
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'users', profile.uid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadPrivateGeminiKey(uid: string): Promise<string> {
  const path = `users_private/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users_private', uid));
    if (!snap.exists()) return '';
    const data = snap.data() as { geminiApiKey?: string };
    return typeof data.geminiApiKey === 'string' ? data.geminiApiKey : '';
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function savePrivateGeminiKey(uid: string, geminiApiKey: string): Promise<void> {
  const path = `users_private/${uid}`;
  try {
    await setDoc(doc(db, 'users_private', uid), {
      uid,
      geminiApiKey: geminiApiKey.trim().slice(0, 300),
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
