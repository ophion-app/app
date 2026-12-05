import { openDatabaseAsync } from 'expo-sqlite';
import { openStudyStore } from './study-store';

export const openExpoStudyStore = async (scopeId: string) => {
  const db = await openDatabaseAsync('ophion-study.sqlite', {
    useNewConnection: true,
  });
  try {
    await db.execAsync('PRAGMA busy_timeout = 5000');
    return await openStudyStore(db, scopeId);
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
};
