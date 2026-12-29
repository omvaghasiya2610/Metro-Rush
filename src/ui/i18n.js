/**
 * Lightweight runtime i18n dictionary for Metro Rush core UI labels (en / hi / es).
 */

export const SUPPORTED_LANGUAGES = ['en', 'hi', 'es'];

const DICTIONARY = {
  en: {
    'menu.play': 'PLAY RUN',
    'nav.missions': 'MISSIONS',
    'nav.garage': 'GARAGE',
    'nav.shop': 'SHOP',
    'nav.events': 'EVENTS',
    'nav.profile': 'PROFILE',
    'nav.ranks': 'Ranks',
    'nav.settings': 'Settings',
    'profile.title': 'Runner Profile & Stats',
    'settings.title': 'Settings',
    'settings.secGraphics': 'Graphics & Performance',
    'settings.qualityLabel': 'Graphics Quality',
    'settings.secAudio': 'Sound & Ghost',
    'settings.secControls': 'Controls & Accessibility',
    'settings.swipeLabel': 'Touch Swipe Sensitivity',
    'settings.secLang': 'Language & Save Data',
    'settings.langLabel': 'Language',
    'settings.backupBtn': '💾 Save Backup (Export / Import)',
    'settings.resetBtn': 'Reset Save Data',
    'settings.resetConfirmTitle': 'Reset All Progress?',
    'settings.resetConfirmDesc': 'This clears Coins, Keys, Unlocked Runners/Boards, Missions, and High Score.',
    'settings.resetConfirmBtn': 'Yes, Reset Save',
    'pause.title': 'Game Paused',
    'pause.resume': 'Resume Run',
    'pause.restart': 'Restart Run',
    'pause.home': 'Home Menu',
    'results.title': 'Run Finished!',
    'results.playAgain': '▶ Play Again',
    'results.home': '🏠 Home & Garage',
    'profile.stats': 'Stats',
    'profile.achievements': 'Achievements',
    'profile.history': 'History',
  },
  hi: {
    'menu.play': 'दौड़ शुरू करें',
    'nav.missions': 'मिशन',
    'nav.garage': 'गैराज',
    'nav.shop': 'दुकान',
    'nav.events': 'इवेंट्स',
    'nav.profile': 'प्रोफ़ाइल',
    'nav.ranks': 'रैंकिंग',
    'nav.settings': 'सेटिंग्स',
    'profile.title': 'रनर प्रोफ़ाइल और आँकड़े',
    'settings.title': 'सेटिंग्स',
    'settings.secGraphics': 'ग्राफिक्स और परफॉर्मेंस',
    'settings.qualityLabel': 'ग्राफिक्स क्वालिटी',
    'settings.secAudio': 'साउंड और घोस्ट रनर',
    'settings.secControls': 'कंट्रोल्स और एक्सेसिबिलिटी',
    'settings.swipeLabel': 'स्वाइप सेंसिटिविटी',
    'settings.secLang': 'भाषा और सेव डेटा',
    'settings.langLabel': 'भाषा (Language)',
    'settings.backupBtn': '💾 सेव बैकअप (एक्सपोर्ट / इम्पोर्ट)',
    'settings.resetBtn': 'सेव डेटा रीसेट करें',
    'settings.resetConfirmTitle': 'सारा डेटा रीसेट करें?',
    'settings.resetConfirmDesc': 'इससे कॉइन्स, कीज़, रनर्स, बोर्ड्स और हाई स्कोर हट जाएंगे।',
    'settings.resetConfirmBtn': 'हाँ, रीसेट करें',
    'pause.title': 'गेम रुका है',
    'pause.resume': 'जारी रखें',
    'pause.restart': 'फिर से दौड़ें',
    'pause.home': 'होम मेनू',
    'results.title': 'दौड़ समाप्त!',
    'results.playAgain': '▶ फिर खेलें',
    'results.home': '🏠 होम और गैराज',
    'profile.stats': 'आँकड़े',
    'profile.achievements': 'उपलब्धियाँ',
    'profile.history': 'इतिहास',
  },
  es: {
    'menu.play': 'JUGAR AHORA',
    'nav.missions': 'MISIONES',
    'nav.garage': 'GARAJE',
    'nav.shop': 'TIENDA',
    'nav.events': 'EVENTOS',
    'nav.profile': 'PERFIL',
    'nav.ranks': 'Ranking',
    'nav.settings': 'Ajustes',
    'profile.title': 'Perfil y Estadísticas',
    'settings.title': 'Ajustes',
    'settings.secGraphics': 'Gráficos y Rendimiento',
    'settings.qualityLabel': 'Calidad Gráfica',
    'settings.secAudio': 'Sonido y Fantasma',
    'settings.secControls': 'Controles y Accesibilidad',
    'settings.swipeLabel': 'Sensibilidad Táctil',
    'settings.secLang': 'Idioma y Guardado',
    'settings.langLabel': 'Idioma',
    'settings.backupBtn': '💾 Copia de Seguridad (JSON)',
    'settings.resetBtn': 'Restablecer Progreso',
    'settings.resetConfirmTitle': '¿Restablecer todo el progreso?',
    'settings.resetConfirmDesc': 'Borrará Monedas, Llaves, Corredores, Tablas y Récord.',
    'settings.resetConfirmBtn': 'Sí, Restablecer',
    'pause.title': 'Juego Pausado',
    'pause.resume': 'Reanudar',
    'pause.restart': 'Reiniciar',
    'pause.home': 'Menú Principal',
    'results.title': '¡Carrera Terminada!',
    'results.playAgain': '▶ Jugar de Nuevo',
    'results.home': '🏠 Inicio y Garaje',
    'profile.stats': 'Estadísticas',
    'profile.achievements': 'Logros',
    'profile.history': 'Historial',
  },
};

export function t(lang, key, fallback = '') {
  const dict = DICTIONARY[lang] || DICTIONARY.en;
  return dict[key] || DICTIONARY.en[key] || fallback || key;
}

export function applyLanguage(lang = 'en', root = document) {
  const safeLang = SUPPORTED_LANGUAGES.includes(lang) ? lang : 'en';
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = safeLang;
  }
  const nodes = root?.querySelectorAll?.('[data-i18n]') || [];
  for (const el of nodes) {
    const key = el.dataset?.i18n;
    if (key) {
      el.textContent = t(safeLang, key, el.textContent);
    }
  }
  return safeLang;
}
