import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import { compileRepertoirePositions } from '../srs/repertoireGraph';
import { clampEase, clampInterval } from '../srs/sm2';
import type {
  AcceptedAlternative,
  MistakeLog,
  Repertoire,
  RepertoireLine,
  ReviewCard,
  UserProfile,
} from '../types';
import { db, handleFirestoreError, OperationType } from './config';

const MAX_LINES_JSON = 120_000;
const MAX_ALTS_JSON = 40_000;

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

interface StoredRepertoire {
  id: string;
  uid: string;
  name: string;
  side: 'white' | 'black';
  description: string;
  sourceKey: string;
  lineCount: number;
  positionCount: number;
  linesJson: string;
  alternativesJson: string;
  createdAt: string;
  updatedAt: string;
}

function hydrateRepertoire(raw: StoredRepertoire): Repertoire {
  let lines: RepertoireLine[] = [];
  let alternatives: Record<string, AcceptedAlternative[]> = {};
  try {
    const parsed = JSON.parse(raw.linesJson);
    if (Array.isArray(parsed)) lines = parsed as RepertoireLine[];
  } catch {
    lines = [];
  }
  try {
    const parsed = JSON.parse(raw.alternativesJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      alternatives = parsed as Record<string, AcceptedAlternative[]>;
    }
  } catch {
    alternatives = {};
  }
  return {
    id: raw.id,
    uid: raw.uid,
    name: raw.name,
    side: raw.side,
    description: raw.description,
    sourceKey: raw.sourceKey,
    lines,
    alternatives,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export async function loadUserRepertoires(uid: string): Promise<Repertoire[]> {
  const path = 'repertoires';
  try {
    const q = query(collection(db, 'repertoires'), where('uid', '==', uid), limit(50));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => hydrateRepertoire(d.data() as StoredRepertoire));
    items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveRepertoire(repertoire: Repertoire): Promise<void> {
  const id = repertoire.id.slice(0, 160);
  const path = `repertoires/${id}`;
  const linesJson = JSON.stringify(repertoire.lines.slice(0, 100));
  const alternativesJson = JSON.stringify(repertoire.alternatives || {});

  if (linesJson.length > MAX_LINES_JSON) {
    throw new Error('This repertoire is too large to save in one pack. Split some lines into a new repertoire.');
  }
  if (alternativesJson.length > MAX_ALTS_JSON) {
    throw new Error('Too many accepted alternatives in this repertoire. Remove a few before saving.');
  }

  const positionCount = Math.min(1000, compileRepertoirePositions(repertoire).length);
  const payload: StoredRepertoire = {
    id,
    uid: repertoire.uid.slice(0, 128),
    name: (repertoire.name.trim() || 'Untitled Repertoire').slice(0, 80),
    side: repertoire.side === 'black' ? 'black' : 'white',
    description: (repertoire.description || '').slice(0, 400),
    sourceKey: (repertoire.sourceKey.trim() || 'custom').slice(0, 60),
    lineCount: Math.min(100, repertoire.lines.length),
    positionCount,
    linesJson,
    alternativesJson,
    createdAt: (repertoire.createdAt || new Date().toISOString()).slice(0, 40),
    updatedAt: new Date().toISOString().slice(0, 40),
  };

  try {
    await setDoc(doc(db, 'repertoires', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function deleteRefsInChunks(refs: DocumentReference[]): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const ref of refs.slice(i, i + CHUNK_SIZE)) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

async function collectMatchingRefs(
  collectionName: string,
  uid: string,
  repertoireId: string
): Promise<DocumentReference[]> {
  const refs: DocumentReference[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  const pageSize = 500;
  for (let page = 0; page < 20; page++) {
    const q: Query<DocumentData> = cursor
      ? query(collection(db, collectionName), where('uid', '==', uid), startAfter(cursor), limit(pageSize))
      : query(collection(db, collectionName), where('uid', '==', uid), limit(pageSize));
    const snap: QuerySnapshot<DocumentData> = await getDocs(q);
    for (const d of snap.docs) {
      if ((d.data() as { repertoireId?: string }).repertoireId === repertoireId) {
        refs.push(d.ref);
      }
    }
    if (snap.docs.length < pageSize) break;
    cursor = snap.docs[snap.docs.length - 1];
  }
  return refs;
}

export async function deleteRepertoireCascade(uid: string, repertoireId: string): Promise<void> {
  const path = `repertoires/${repertoireId}`;
  try {
    const [cardRefs, logRefs] = await Promise.all([
      collectMatchingRefs('reviewCards', uid, repertoireId),
      collectMatchingRefs('mistakeLogs', uid, repertoireId),
    ]);

    const refsToDelete = [...cardRefs, ...logRefs];
    if (refsToDelete.length > 0) {
      await deleteRefsInChunks(refsToDelete);
    }
    await deleteDoc(doc(db, 'repertoires', repertoireId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function loadUserReviewCards(uid: string): Promise<ReviewCard[]> {
  const path = 'reviewCards';
  try {
    const q = query(collection(db, 'reviewCards'), where('uid', '==', uid), limit(500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ReviewCard);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveReviewCard(card: ReviewCard): Promise<void> {
  const id = card.id.slice(0, 200);
  const path = `reviewCards/${id}`;
  const now = new Date().toISOString().slice(0, 40);
  const payload: ReviewCard = {
    id,
    uid: card.uid.slice(0, 128),
    repertoireId: card.repertoireId.slice(0, 160),
    fenKey: card.fenKey.slice(0, 100),
    fen: card.fen.slice(0, 120),
    side: card.side === 'black' ? 'black' : 'white',
    status: card.status,
    reps: Math.max(0, Math.min(10_000, Math.round(card.reps))),
    intervalDays: clampInterval(card.intervalDays),
    ease: clampEase(card.ease),
    lapses: Math.max(0, Math.min(10_000, Math.round(card.lapses))),
    dueDate: card.dueDate.slice(0, 40),
    lastReviewedAt: (card.lastReviewedAt || '').slice(0, 40),
    lastMistake: (card.lastMistake || '').slice(0, 300),
    createdAt: (card.createdAt || now).slice(0, 40),
    updatedAt: now,
  };
  try {
    await setDoc(doc(db, 'reviewCards', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadUserMistakeLogs(uid: string): Promise<MistakeLog[]> {
  const path = 'mistakeLogs';
  try {
    const q = query(collection(db, 'mistakeLogs'), where('uid', '==', uid), limit(200));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as MistakeLog);
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createMistakeLog(log: MistakeLog): Promise<void> {
  const id = log.id.slice(0, 200);
  const path = `mistakeLogs/${id}`;
  const payload: MistakeLog = {
    id,
    uid: log.uid.slice(0, 128),
    repertoireId: log.repertoireId.slice(0, 160),
    repertoireName: (log.repertoireName.trim() || 'Repertoire').slice(0, 80),
    lineTitle: (log.lineTitle.trim() || 'Opening Line').slice(0, 120),
    cardId: log.cardId.slice(0, 200),
    fenKey: log.fenKey.slice(0, 100),
    fen: log.fen.slice(0, 120),
    side: log.side === 'black' ? 'black' : 'white',
    playedSan: (log.playedSan.trim() || '?').slice(0, 20),
    playedUci: (log.playedUci.trim() || '0000').slice(0, 10),
    expectedSan: (log.expectedSan.trim() || '?').slice(0, 20),
    expectedUci: (log.expectedUci.trim() || '0000').slice(0, 10),
    cpLoss: Math.max(0, Math.min(20_000, Math.round(log.cpLoss))),
    verdict: log.verdict,
    refutationSan: (log.refutationSan || '').slice(0, 120),
    note: (log.note || '').slice(0, 500),
    createdAt: (log.createdAt || new Date().toISOString()).slice(0, 40),
  };
  try {
    await setDoc(doc(db, 'mistakeLogs', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteMistakeLog(logId: string): Promise<void> {
  const path = `mistakeLogs/${logId}`;
  try {
    await deleteDoc(doc(db, 'mistakeLogs', logId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
