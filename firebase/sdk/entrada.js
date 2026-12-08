/*
 * GSL — o Firebase JS SDK (modular, versao fixa no package.json) que vai DENTRO do projeto do Apps Script.
 *
 * O esbuild junta so as pecas que a Situacao de Carga usa (app, auth por token personalizado e Firestore)
 * num arquivo so, para o Chrome 109, e expoe tudo em window.GSLFirebase. O ferramentas/embutir-firebase.js
 * comprime (gzip) e escreve em base64url no GSL/FirebaseSdk.html (como o leitor de PDF): a tela pede pela
 * acao sdkFirebase, descomprime e roda. Nao depende da gstatic (a rede da Bartofil pode barrar CDN).
 */
import { initializeApp, deleteApp, SDK_VERSION } from 'firebase/app';
import {
  initializeAuth, inMemoryPersistence, signInWithCustomToken, signOut, connectAuthEmulator
} from 'firebase/auth';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
  connectFirestoreEmulator, collection, doc, onSnapshot, runTransaction, writeBatch, increment,
  serverTimestamp, getDoc, getDocs, setDoc, terminate, clearIndexedDbPersistence, query, where, limit
} from 'firebase/firestore';

window.GSLFirebase = {
  versao: SDK_VERSION,
  initializeApp, deleteApp,
  initializeAuth, inMemoryPersistence, signInWithCustomToken, signOut, connectAuthEmulator,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
  connectFirestoreEmulator, collection, doc, onSnapshot, runTransaction, writeBatch, increment,
  serverTimestamp, getDoc, getDocs, setDoc, terminate, clearIndexedDbPersistence, query, where, limit
};
