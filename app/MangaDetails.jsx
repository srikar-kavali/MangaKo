import React, { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import {
    View, Text, Image, StyleSheet, ActivityIndicator,
    ScrollView, Pressable, SafeAreaView, StatusBar, useWindowDimensions, Platform,
} from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import dragonLogo from "../assets/dragonLogoTransparent.png";
import SourceCover, { coverSources } from "../components/SourceCover";
import { proxied as proxiedAsura } from '../manga_api/asurascans';
import { getMangapillManga, mangapillChapterNumber, proxied as proxiedMangapill, unwrapImageProxyUrl } from '../manga_api/mangapill';
import { proxied as proxiedMgeko } from '../manga_api/mgeko';
import {
    getMangadexManga, proxied as proxiedMangadex,
    toMangadexChapterKey,
} from '../manga_api/mangadex';
import { getManhwaById } from '../manga_api/hardcodedManhwas';
import { canonicalMetadataFor } from '../services/canonicalMetadata';
import { Ionicons } from '@expo/vector-icons';
import { addFavorite, removeFavorite, getFavorites, getLastReadChapter, saveLastReadChapter, clearNewChapterFlag, touchLastViewed, newChapterKey } from "./searchStorage";
import { getCoverUrl as getStaticCover } from "../services/coverurls";
import { discoverReadingSources, sourcePreferenceKey, sourceSelectionKey, seriesMetadataKey, sourceStorageKey, sourceDetailPath, highestChapterNumber, compareChapterCoverage } from "../services/sourceOptions";
import { queueLibrarySync } from "../services/accountSync";
import OfflineDownloadPanel from '../components/OfflineDownloadPanel';

const C = {
    bg0:'#07070a', bg1:'#0c0c10', bg2:'#111118', bg3:'#18181f', bg4:'#1f1f28',
    border:'rgba(255,255,255,0.06)', borderMid:'rgba(255,255,255,0.10)',
    text1:'#eeedf0', text2:'#7c7b88', text3:'#38373f',
    accent:'#7c6af5', accentBright:'#9d8fff',
    accentDim:'rgba(124,106,245,0.14)', accentBorder:'rgba(124,106,245,0.28)',
    green:'#34d399', greenDim:'rgba(52,211,153,0.10)', greenBorder:'rgba(52,211,153,0.25)',
    star:'#fbbf24', danger:'#f87171',
};

const PAGE_SIZE = 50;
const BACKEND = process.env.EXPO_PUBLIC_CHAPTERS_API;
const STATUS_OPTIONS = ['Reading', 'Completed', 'On Hold', 'Dropped', 'Plan to Read', 'Unfollow'];

function extractNum(ch) {
    if (typeof ch?.number === 'number' && !isNaN(ch.number)) return ch.number;
    if (ch?.url && String(ch.url).includes('mangapill.com/chapters/')) {
        const parsed = mangapillChapterNumber(ch);
        return parsed === null ? NaN : parsed;
    }
    const raw = ch?.id ?? ch?.url ?? ch?.title ?? '';
    const s = String(raw);
    const slug = s.includes('/') ? (s.split('/').filter(Boolean).pop() || s) : s;
    const chMatch = slug.match(/chapter[-_]?(\d+(\.\d+)?)/i);
    if (chMatch) return parseFloat(chMatch[1]);
    const m = slug.match(/(\d+(\.\d+)?)(?!.*\d)/); // trailing number in slug
    return m ? parseFloat(m[1]) : NaN;
}
function displayTitle(ch) {
    if (ch?.title) return ch.title;
    if (ch?.chapter != null) return `Chapter ${ch.chapter}`;
    return ch?.name || 'Chapter';
}

const normalizeKey = (key) => {
    if (!key) return '';
    if (key.includes('mangapill.com')) {
        const parts = key.split('/').filter(Boolean);
        const index = parts.indexOf('manga');
        if (index !== -1 && parts[index + 1]) {
            return parts.slice(index + 1).join('__');
        } else {
            return parts.pop() || key;
        }
    }
    return key;
};

const MangaDetails = () => {
    const { seriesId, mangapillUrl, source, title: titleParam, sourceChoice, coverUrl: coverParam } = useLocalSearchParams();
    const router = useRouter();
    const { width: viewportWidth } = useWindowDimensions();
    const isWide = viewportWidth >= 800;
    const scrollRef = useRef(null);

    const [loading, setLoading] = useState(true);
    const [fetchError, setFetchError] = useState('');
    const [retryNonce, setRetryNonce] = useState(0);
    const [ascending, setAscending] = useState(false);
    const [page, setPage] = useState(1);
    const [isFav, setIsFav] = useState(false);
    const [mangaData, setMangaData] = useState(null);
    const [chapters, setChapters] = useState([]);
    const [lastRead, setLastRead] = useState(null);
    const [statusOpen, setStatusOpen] = useState(false);
    const [status, setStatus] = useState(null);
    const [sourceOptions, setSourceOptions] = useState([]);
    const [sourcesLoading, setSourcesLoading] = useState(false);
    const [preferredSource, setPreferredSource] = useState(null);
    const [sharedMetadata, setSharedMetadata] = useState(null);
    const [resumeSuggestion, setResumeSuggestion] = useState(null);

    const isMgeko = source === 'mgeko' || String(seriesId).startsWith('mgeko__');
    const isMangadex = source === 'mangadex' || String(seriesId).startsWith('mangadex__');
    const isAsura = source === 'asura' && !isMgeko && !isMangadex;
    const isMangapill = !isMgeko && !isMangadex && (source === 'mangapill' || !!mangapillUrl || String(seriesId).includes('__'));

    const storageKey = useMemo(() => normalizeKey(seriesId || mangapillUrl), [seriesId, mangapillUrl]);

    const resolvedMangapillUrl = useMemo(() => {
        const raw = mangapillUrl || seriesId;
        if (!raw) return null;
        if (raw.includes('mangapill.com')) return raw;
        if (isMangapill && raw.includes('__')) {
            return `https://mangapill.com/manga/${raw.replace('__', '/')}`;
        }
        return raw;
    }, [mangapillUrl, seriesId, isMangapill]);

    useFocusEffect(
        useCallback(() => {
            if (!storageKey) return;
            setLastRead(null);
            getLastReadChapter(storageKey)
                .then(val => setLastRead(val ?? null))
                .catch(() => {});
            touchLastViewed(storageKey).catch(() => {});
        }, [storageKey])
    );

    useEffect(() => {
        (async () => {
            if (!storageKey) return;
            const favs = await getFavorites().catch(() => []);
            setIsFav(favs.some(f => f.url === storageKey));
            const s = await AsyncStorage.getItem(`status:${storageKey}`).catch(() => null);
            setStatus(s || null);
        })();
    }, [storageKey]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            setLoading(true);
            setFetchError('');
            setMangaData(null);
            setChapters([]);
            setSourceOptions([]);
            setResumeSuggestion(null);
            try {
                if (isMangapill && resolvedMangapillUrl) {
                    const data = await getMangapillManga(resolvedMangapillUrl);
                    if (!cancelled) {
                        setMangaData(data);
                        setChapters(data.chapters || []);
                        if (data.chapters?.length) {
                            await AsyncStorage.setItem(`chapterCount:${storageKey}`, String(data.chapters.length)).catch(() => {});
                            await AsyncStorage.setItem(`updatedAt:${storageKey}`, String(Date.now())).catch(() => {});
                            const newest = [...data.chapters].sort((a, b) => extractNum(b) - extractNum(a))[0];
                            if (newest?.id) {
                                await AsyncStorage.setItem(`latestChapter:${storageKey}`, newest.id).catch(() => {});
                            }
                        }
                    }
                } else if ((isAsura || isMgeko) && seriesId) {
                    const localData = getManhwaById(seriesId);
                    if (!cancelled && localData) setMangaData(localData);

                    const endpoint = isMgeko ? 'mgeko-chapters' : 'asura-chapters';
                    if (!BACKEND) throw new Error('EXPO_PUBLIC_CHAPTERS_API is missing. Configure the chapters backend URL and restart Expo.');
                    const requestUrl = `${BACKEND.replace(/\/$/, '')}/api/${endpoint}?seriesId=${encodeURIComponent(seriesId)}${isMgeko ? '&live=1&metadata=1' : ''}`;
                    let res;
                    try {
                        res = await fetch(requestUrl);
                    } catch (networkError) {
                        throw new Error(`Unable to reach ${requestUrl}. Check your backend deployment, browser Network tab, and CORS configuration. ${networkError?.message || ''}`);
                    }
                    if (!res.ok) throw new Error(`Chapter API returned HTTP ${res.status}: ${requestUrl}`);
                    const json = await res.json();
                    if (!Array.isArray(json?.chapters)) throw new Error(`Unexpected chapter response from ${requestUrl}`);
                    if (!cancelled && json.chapters) {
                        if (isMgeko && json.metadata) {
                            setMangaData(previous => ({
                                ...(previous || {}), title: previous?.title || titleParam || '',
                                description: json.metadata.description || previous?.description || '',
                                cover: json.metadata.cover || previous?.cover || '',
                            }));
                        }
                        setChapters(json.chapters);
                        if (json.total) {
                            await AsyncStorage.setItem(`chapterCount:${storageKey}`, String(json.total)).catch(() => {});
                            await AsyncStorage.setItem(`updatedAt:${storageKey}`, String(Date.now())).catch(() => {});
                            const newest = [...json.chapters]
                                .sort((a, b) => extractNum(b) - extractNum(a))[0];

                            if (newest?.id) {
                                const latestKey = `latestChapter:${storageKey}`;
                                const newFlagKey = newChapterKey(storageKey);

                                const oldLatest = await AsyncStorage.getItem(latestKey);

                                if (oldLatest && oldLatest !== String(newest.id)) {
                                    const oldLatestNum = extractNum({ id: oldLatest });
                                    const lastReadNum = extractNum({ id: lastRead });

                                    const wasCaughtUp =
                                        !isNaN(oldLatestNum) &&
                                        !isNaN(lastReadNum) &&
                                        lastReadNum >= oldLatestNum;

                                    await AsyncStorage.setItem(
                                        newFlagKey,
                                        JSON.stringify({
                                            ts: Date.now(),
                                            wasCaughtUp,
                                        })
                                    );
                                }

                                await AsyncStorage.setItem(
                                    latestKey,
                                    String(newest.id)
                                );
                            }
                        }
                    }
                } else if (isMangadex && seriesId) {
                    const data = await getMangadexManga(seriesId);
                    if (!cancelled) {
                        setMangaData(data);
                        setChapters(data.chapters || []);
                        if (data.chapters?.length) {
                            await AsyncStorage.setItem(`chapterCount:${storageKey}`, String(data.chapters.length)).catch(() => {});
                            await AsyncStorage.setItem(`updatedAt:${storageKey}`, String(Date.now())).catch(() => {});
                            const newest = data.chapters[data.chapters.length - 1];
                            if (newest?.id) {
                                await AsyncStorage.setItem(
                                    `latestChapter:${storageKey}`,
                                    toMangadexChapterKey(newest.chapter, newest.id)
                                ).catch(() => {});
                            }
                        }
                    }
                }
            } catch(e) {
                if (!cancelled) {
                    setFetchError(e?.message || 'Unable to retrieve this title.');
                    // Keep locally available metadata and reading progress, even if chapter loading fails.
                    setChapters([]);
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [seriesId, resolvedMangapillUrl, source, isMangapill, isMangadex, retryNonce]);


    // Cross-provider artwork and description belong to the SERIES, not a
    // particular chapter provider. Retain usable metadata when moving from
    // MangaPill to live-only Mgeko pages that have no local catalog entry.
    useEffect(() => {
        const name = mangaData?.title || mangaData?.name || titleParam;
        if (!name) return;
        let cancelled = false;
        (async () => {
            const key = seriesMetadataKey(name);
            const prior = await AsyncStorage.getItem(key).then(v => v ? JSON.parse(v) : {}).catch(() => ({}));
            const favorites = await getFavorites().catch(() => []);
            const previousFavorite = favorites.find(f =>
                String(f.title || '').toLowerCase().trim() === String(name).toLowerCase().trim()
                && (f.cover || f.coverUrl || f.description));
            const freshCover = getStaticCover(storageKey) ||
                (isMgeko ? (prior.cover || previousFavorite?.cover || previousFavorite?.coverUrl) : null) ||
                mangaData?.image || mangaData?.cover || mangaData?.coverUrl || coverParam;
            const freshDescription = mangaData?.description;
            const meaningful = text => !!text && !/^no description available\.?$/i.test(String(text).trim());
            const meta = {
                cover: unwrapImageProxyUrl(freshCover || prior.cover || previousFavorite?.cover || previousFavorite?.coverUrl || ''),
                description: meaningful(freshDescription) ? freshDescription :
                    meaningful(prior.description) ? prior.description :
                    meaningful(previousFavorite?.description) ? previousFavorite.description : '',
            };
            if (cancelled) return;
            setSharedMetadata(meta);
            if (meta.cover || meta.description) await AsyncStorage.setItem(key, JSON.stringify(meta)).catch(() => {});
        })();
        return () => { cancelled = true; };
    }, [mangaData?.title, mangaData?.name, mangaData?.description, mangaData?.image,
        mangaData?.cover, mangaData?.coverUrl, titleParam, coverParam, storageKey, isMgeko]);

    // A source swap never transfers read flags. Instead suggest the nearest
    // SAME-NUMBERED chapter explicitly, keeping the original provider's last
    // read timestamp/chapter unchanged until the user opens the suggestion.
    useEffect(() => {
        let cancelled = false;
        setResumeSuggestion(null);
        if (!sourceOptions.length || !chapters.length || !storageKey) return;
        (async () => {
            const raw = await AsyncStorage.getItem('lastReadChapters');
            const progress = raw ? JSON.parse(raw) : {};
            if (progress[storageKey]?.chapterUrl) return;
            const candidates = sourceOptions
                .filter(opt => sourceStorageKey(opt) !== storageKey)
                .map(opt => ({ opt, progress: progress[sourceStorageKey(opt)] }))
                .filter(x => x.progress?.chapterUrl)
                .sort((a, b) => (b.progress.timestamp || 0) - (a.progress.timestamp || 0));
            for (const candidate of candidates) {
                const number = candidate.opt.source === 'mangapill'
                    ? mangapillChapterNumber({ url: candidate.progress.chapterUrl })
                    : extractNum({ id: candidate.progress.chapterUrl });
                if (number == null || !Number.isFinite(number)) continue;
                const matches = chapters.filter(ch => extractNum(ch) === number);
                if (matches.length === 1) {
                    if (!cancelled) setResumeSuggestion({
                        chapter: matches[0], number, source: candidate.opt.label,
                    });
                    break;
                }
            }
        })().catch(() => {});
        return () => { cancelled = true; };
    }, [sourceOptions, chapters, storageKey, lastRead]);

    // Discover compatible sources only after the primary title has loaded.
    // The selected source retains its own last-read chapter and favorite key.
    useEffect(() => {
        if (loading || fetchError || !chapters.length) return;
        const title = mangaData?.title || mangaData?.name || titleParam;
        const currentSource = isMgeko ? 'mgeko' : isAsura ? 'asura' : isMangadex ? 'mangadex' : isMangapill ? 'mangapill' : null;
        const currentId = isMangapill ? resolvedMangapillUrl : seriesId;
        if (!title || !currentSource || !currentId) return;
        let cancelled = false;
        setSourceOptions([]);
        setSourcesLoading(true);
        (async () => {
            const pref = await AsyncStorage.getItem(sourcePreferenceKey(title)).catch(() => null);
            const discovered = await discoverReadingSources({
                title, currentSource, currentId, currentCount: chapters.length,
            });
            const available = discovered.map(opt =>
                opt.source === currentSource && opt.id === currentId
                    ? { ...opt, latestNumber: highestChapterNumber(chapters, currentSource) }
                    : opt
            );
            if (cancelled) return;
            setPreferredSource(pref);
            setSourceOptions(available);
            setSourcesLoading(false);
            if (sourceChoice === '1' || available.length < 2) return;
            const preferred = pref ? available.find(opt => opt.source === pref) : null;
            const recommended = [...available].filter(opt => Number.isFinite(opt.count))
                .sort(compareChapterCoverage)[0];
            const current = available.find(opt => opt.source === currentSource && opt.id === currentId);
            // Prefer the newest numbered chapter, not raw entry count:
            // a provider with split parts 36.1/36.2 may have more entries
            // even though another source has newer full chapters.
            const chosen = preferred || (
                recommended && current && compareChapterCoverage(recommended, current) < 0
                    ? recommended : null
            );
            if (chosen && (chosen.source !== currentSource || chosen.id !== currentId)) {
                router.replace(sourceDetailPath(chosen, title));
            }
        })().catch(() => { if (!cancelled) setSourcesLoading(false); });
        return () => { cancelled = true; };
    }, [loading, fetchError, mangaData?.title, mangaData?.name, titleParam, chapters.length,
        isMgeko, isAsura, isMangapill, resolvedMangapillUrl, seriesId, sourceChoice, lastRead]);

    const switchSource = async option => {
        const title = mangaData?.title || mangaData?.name || titleParam;
        if (!title) return;
        await AsyncStorage.multiSet([
            [sourcePreferenceKey(title), option.source],
            [sourceSelectionKey(title), JSON.stringify({ source: option.source, id: option.id })],
        ]).catch(() => {});
        queueLibrarySync();
        setPreferredSource(option.source);
        router.replace(sourceDetailPath(option, title));
    };

    const canonicalMetadata = canonicalMetadataFor(titleParam || mangaData?.title || mangaData?.name);
    const getCoverCandidates = () => coverSources(
        canonicalMetadata?.cover, mangaData?.image, mangaData?.cover, mangaData?.coverUrl,
        sharedMetadata?.cover, coverParam, getStaticCover(storageKey)
    );
    const getCoverUrl = () => getCoverCandidates()[0] || null;

    const getFavData = () => {
        const freshCover = getCoverUrl();
        return {
            url: storageKey,
            title: canonicalMetadata?.title || mangaData?.title || mangaData?.name || titleParam || 'Manga',
            description: canonicalMetadata?.description || mangaData?.description || sharedMetadata?.description || '',
            coverUrl: freshCover,
            cover: freshCover,
            source: isMangadex ? 'mangadex' : isMangapill ? 'mangapill' : isMgeko ? 'mgeko' : 'asura',
        };
    };

    const handleStatus = async (opt) => {
        setStatusOpen(false);
        if (opt === 'Unfollow') {
            await removeFavorite(storageKey);
            await AsyncStorage.removeItem(`status:${storageKey}`);
            setIsFav(false); setStatus(null);
        } else {
            setStatus(opt);
            await AsyncStorage.setItem(`status:${storageKey}`, opt);
            if (!isFav) { await addFavorite(getFavData()); setIsFav(true); }
        }
    };

    const toggleFav = async () => {
        if (isFav) {
            await removeFavorite(storageKey);
            await AsyncStorage.removeItem(`status:${storageKey}`);
            setIsFav(false); setStatus(null);
        } else {
            await addFavorite(getFavData());
            setIsFav(true);
            await AsyncStorage.setItem(`status:${storageKey}`, 'Reading');
            setStatus('Reading');
        }
    };

    const handleChapter = async (ch) => {
        const cId = isMangadex ? toMangadexChapterKey(ch.chapter, ch.id) : (ch.id ?? ch.url);
        if (storageKey) {
            await saveLastReadChapter(storageKey, cId);
            setLastRead(cId);
            await clearNewChapterFlag(storageKey);
        }
        if (isMangapill) {
            router.push(`/ReadChapter?chapterUrl=${encodeURIComponent(ch.url ?? cId)}&mangapillUrl=${encodeURIComponent(resolvedMangapillUrl)}&source=mangapill`);
        } else if (isAsura) {
            router.push(`/ReadChapter?seriesId=${encodeURIComponent(seriesId)}&chapterId=${encodeURIComponent(cId)}&source=asura`);
        } else if (isMgeko) {
            router.push(`/ReadChapter?seriesId=${encodeURIComponent(seriesId)}&chapterId=${encodeURIComponent(cId)}&source=mgeko`);
        } else if (isMangadex) {
            router.push(`/ReadChapter?seriesId=${encodeURIComponent(seriesId)}&chapterId=${encodeURIComponent(cId)}&source=mangadex`);
        }
    };

    const sorted = useMemo(() => [...chapters].sort((a, b) => {
        const na = extractNum(a), nb = extractNum(b);
        if (isNaN(na) && isNaN(nb)) return 0;
        if (isNaN(na)) return 1; if (isNaN(nb)) return -1;
        return ascending ? na - nb : nb - na;
    }), [chapters, ascending]);

    const total = sorted.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const start = (page - 1) * PAGE_SIZE;
    const paged = sorted.slice(start, Math.min(start + PAGE_SIZE, total));
    const navPage = (d) => {
        const n = page + d;
        if (n < 1 || n > totalPages) return;
        setPage(n);
        scrollRef.current?.scrollTo({ y: 0, animated: true });
    };

    if (loading) return (
        <SafeAreaView style={S.safe}>
            <StatusBar barStyle="light-content" backgroundColor={C.bg0} />
            <View style={S.loadWrap}><ActivityIndicator size="large" color={C.accent} /></View>
        </SafeAreaView>
    );

    const title = canonicalMetadata?.title || mangaData?.title || mangaData?.name || titleParam || 'Unknown';
    const coverUrls = getCoverCandidates();
    const displayStatus = canonicalMetadata?.status || mangaData?.status;
    const displayGenres = canonicalMetadata?.genres?.length ? canonicalMetadata.genres : mangaData?.genres;
    const isOngoing = displayStatus === 'Ongoing';
    const srcLabel = isMangadex ? 'MangaDex' : isMangapill ? 'MangaPill' : isMgeko ? 'MgEko' : 'AsuraScans';
    const srcColor = isMangadex ? '#fb923c' : isMangapill ? '#38bdf8' : isMgeko ? '#10b981' : C.accent;

    return (
        <SafeAreaView style={S.safe}>
            <StatusBar barStyle="light-content" backgroundColor={C.bg0} />

            <View style={S.topBar}>
                <Pressable onPress={() => router.replace('/tabs/home')} hitSlop={10}>
                    <Image source={dragonLogo} style={S.logoImg} />
                </Pressable>
                <Text style={S.topTitle} numberOfLines={1}>{title}</Text>
            </View>

            <ScrollView ref={scrollRef} contentContainerStyle={S.scrollContent} showsVerticalScrollIndicator={false}>
                <View style={S.detailsContainer}>

                {/* HERO */}
                <View style={[S.hero, isWide && S.heroWide]}>
                    <View style={S.heroGlow} />
                    <View style={S.coverShadow}>
                        <SourceCover urls={coverUrls} seriesId={storageKey} source={isMgeko ? 'mgeko' : isMangadex ? 'mangadex' : isAsura ? 'asura' : 'mangapill'} style={[S.cover, isWide && S.coverWide]}
                            placeholder={<View style={[S.cover, isWide && S.coverWide, { backgroundColor: C.bg3, alignItems: 'center', justifyContent: 'center' }]}>
                                <Ionicons name="book-outline" size={38} color={C.text3} />
                            </View>} />
                    </View>
                    <View style={S.heroMeta}>
                        <Text style={S.heroEyebrow}>SERIES OVERVIEW</Text>
                        <Text style={[S.heroTitle, isWide && S.heroTitleWide]} numberOfLines={4}>{title}</Text>
                        <View style={S.srcRow}>
                            <View style={[S.srcDot, { backgroundColor: srcColor }]} />
                            <Text style={S.srcText}>{srcLabel}</Text>
                        </View>
                        {displayStatus && (
                            <View style={[S.statusPill,
                                isOngoing
                                    ? { borderColor: C.greenBorder, backgroundColor: C.greenDim }
                                    : { borderColor: C.border, backgroundColor: 'transparent' }
                            ]}>
                                <View style={[S.statusDot, { backgroundColor: isOngoing ? C.green : C.text3 }]} />
                                <Text style={[S.statusText, { color: isOngoing ? C.green : C.text2 }]}>{displayStatus}</Text>
                            </View>
                        )}
                        {displayGenres?.length > 0 && (
                            <View style={S.genreRow}>
                                {displayGenres.slice(0, 3).map((g, i) => (
                                    <View key={i} style={S.genreTag}><Text style={S.genreText}>{g}</Text></View>
                                ))}
                                {displayGenres.length > 3 && <Text style={S.genreMore}>+{displayGenres.length - 3}</Text>}
                            </View>
                        )}
                    </View>
                </View>

                {/* ACTION ROW */}
                <View style={[S.actions, isWide && S.actionsWide]}>
                    <Pressable
                        style={({ pressed }) => [S.readBtn, { opacity: pressed ? 0.85 : 1 }]}
                        onPress={() => {
                            if (lastRead) {
                                if (isMangapill) router.push(`/ReadChapter?chapterUrl=${encodeURIComponent(lastRead)}&mangapillUrl=${encodeURIComponent(resolvedMangapillUrl)}&source=mangapill`);
                                else if (isAsura) router.push(`/ReadChapter?seriesId=${encodeURIComponent(seriesId)}&chapterId=${encodeURIComponent(lastRead)}&source=asura`);
                                else if (isMgeko) router.push(`/ReadChapter?seriesId=${encodeURIComponent(seriesId)}&chapterId=${encodeURIComponent(lastRead)}&source=mgeko`);
                                else if (isMangadex) router.push(`/ReadChapter?seriesId=${encodeURIComponent(seriesId)}&chapterId=${encodeURIComponent(lastRead)}&source=mangadex`);
                            } else if (sorted.length > 0) handleChapter(sorted[sorted.length - 1]);
                        }}
                    >
                        <Ionicons name={lastRead ? 'play' : 'play-skip-forward'} size={14} color="#fff" style={{ marginRight: 7 }} />
                        <Text style={S.readBtnText}>{lastRead ? 'Continue Reading' : 'Start Reading'}</Text>
                    </Pressable>

                    <View style={S.statusWrap}>
                        <Pressable
                            style={({ pressed }) => [S.listBtn, isFav && S.listBtnActive, { opacity: pressed ? 0.85 : 1 }]}
                            onPress={() => setStatusOpen(v => !v)}
                        >
                            <Ionicons name={isFav ? 'bookmark' : 'bookmark-outline'} size={13} color={isFav ? C.green : C.text2} style={{ marginRight: 5 }} />
                            <Text style={[S.listBtnText, isFav && { color: C.green }]}>
                                {status || (isFav ? 'Reading' : 'Add to List')}
                            </Text>
                            <Ionicons name={statusOpen ? 'chevron-up' : 'chevron-down'} size={11} color={isFav ? C.green : C.text3} style={{ marginLeft: 3 }} />
                        </Pressable>
                        {statusOpen && (
                            <>
                                <Pressable style={S.statusMask} onPress={() => setStatusOpen(false)} />
                                <View style={S.statusMenu}>
                                    {STATUS_OPTIONS.map((opt, i) => {
                                        const isUnfollow = opt === 'Unfollow', isActive = status === opt;
                                        return (
                                            <Pressable
                                                key={opt}
                                                style={({ pressed }) => [S.statusOpt, i < STATUS_OPTIONS.length - 1 && { borderBottomWidth: 1, borderBottomColor: C.border }, { opacity: pressed ? 0.7 : 1 }]}
                                                onPress={() => handleStatus(opt)}
                                            >
                                                <Ionicons
                                                    name={isUnfollow ? 'trash-outline' : isActive ? 'checkmark-circle' : 'ellipse-outline'}
                                                    size={14} color={isUnfollow ? C.danger : isActive ? C.green : C.text3}
                                                    style={{ marginRight: 8 }}
                                                />
                                                <Text style={[S.statusOptText, isActive && { color: C.green, fontWeight: '700' }, isUnfollow && { color: C.danger }]}>{opt}</Text>
                                            </Pressable>
                                        );
                                    })}
                                </View>
                            </>
                        )}
                    </View>

                    <Pressable style={({ pressed }) => [S.starBtn, { opacity: pressed ? 0.7 : 1 }]} onPress={toggleFav} hitSlop={10}>
                        <Ionicons name={isFav ? 'star' : 'star-outline'} size={21} color={isFav ? C.star : C.text3} />
                    </Pressable>
                </View>

                {/* SOURCE SELECTOR: only trusted cross-source matches */}
                {(sourceOptions.length > 1 || sourcesLoading) && (
                    <View style={{ marginBottom: 16, padding: 16, borderRadius: 10,
                        backgroundColor: C.bg2, borderWidth: 1, borderColor: C.borderMid, gap: 10 }}>
                        <Text style={{ color: C.text1, fontSize: 14, fontWeight: '800' }}>READING SOURCE</Text>
                        <Text style={{ color: C.text2, fontSize: 12 }}>
                            Sources can split or combine chapters differently. Counts aren't directly comparable, and progress stays separate.
                        </Text>
                        {sourcesLoading && <ActivityIndicator size="small" color={C.accent} />}
                        {sourceOptions.map(option => {
                            const currentId = isMangapill ? resolvedMangapillUrl : seriesId;
                            const active = option.source === (isMangapill ? 'mangapill' : isMgeko ? 'mgeko' : isAsura ? 'asura' : 'mangadex')
                                && option.id === currentId;
                            const best = [...sourceOptions].sort(compareChapterCoverage)[0];
                            const recommended = best?.id === option.id && best?.source === option.source;
                            return (
                                <Pressable key={option.source + ':' + option.id}
                                    accessibilityRole="button" accessibilityState={{ selected: active }}
                                    onPress={() => { if (!active) switchSource(option); }}
                                    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                                        padding: 12, borderWidth: 1, borderRadius: 8,
                                        borderColor: active ? C.accent : C.border,
                                        backgroundColor: active ? C.accentDim : C.bg1, gap: 8 }}>
                                    <View style={{ flex: 1, gap: 3 }}>
                                        <Text style={{ color: C.text1, fontWeight: '700', fontSize: 13 }}>
                                            {option.label}{active ? ' · Selected' : ''}
                                        </Text>
                                        {recommended && (
                                            <Text style={{ color: C.green, fontSize: 11 }}>Latest available chapter</Text>
                                        )}
                                        {preferredSource === option.source && (
                                            <Text style={{ color: C.text2, fontSize: 11 }}>Your preferred source</Text>
                                        )}
                                    </View>
                                    <Text style={{ color: C.text2, fontSize: 12 }}>
                                        {Number.isFinite(option.latestNumber) ? 'Ch. ' + option.latestNumber + ' · ' : ''}
                                        {option.count == null ? 'Chapters unavailable' : option.count + ' entries'}
                                    </Text>
                                    <Ionicons name={active ? 'checkmark-circle' : 'chevron-forward'}
                                        color={active ? C.accent : C.text2} size={17}/>
                                </Pressable>
                            );
                        })}
                    </View>
                )}

                {!!resumeSuggestion && !lastRead && (
                    <View style={{ marginBottom: 16, padding: 14, backgroundColor: C.bg2,
                        borderRadius: 10, borderWidth: 1, borderColor: C.borderMid, gap: 9 }}>
                        <Text style={{ color: C.text1, fontSize: 13, fontWeight: '700' }}>
                            Reading history found on {resumeSuggestion.source}
                        </Text>
                        <Text style={{ color: C.text2, fontSize: 12 }}>
                            You reached chapter {resumeSuggestion.number} there. Numbering and content can differ between sources. Confirm before continuing.
                        </Text>
                        <Pressable accessibilityRole="button"
                            onPress={() => handleChapter(resumeSuggestion.chapter)}
                            style={{ backgroundColor: C.accentDim, padding: 12, borderRadius: 8,
                                borderWidth: 1, borderColor: C.accentBorder }}>
                            <Text style={{ color: C.accentBright, textAlign: 'center', fontWeight: '700' }}>
                                Open matching Chapter {resumeSuggestion.number} on this source
                            </Text>
                        </Pressable>
                    </View>
                )}
                {/* SYNOPSIS */}
                <View style={S.block}>
                    <Text style={S.blockLabel}>ABOUT THIS SERIES</Text>
                    <Text style={S.synopsis}>{canonicalMetadata?.description || mangaData?.description || sharedMetadata?.description || 'No description available.'}</Text>
                </View>

                {/* TAGS */}
                {mangaData?.genres?.length > 0 && (
                    <View style={[S.tagsBlock, { borderTopColor: C.border }]}>
                        {mangaData.genres.map((g, i) => (
                            <View key={i} style={S.tagFull}><Text style={S.tagFullText}>{g}</Text></View>
                        ))}
                    </View>
                )}

                {Platform.OS !== 'web' && isAsura && chapters.length > 0 && (
                    <OfflineDownloadPanel
                        seriesId={seriesId}
                        title={mangaData?.title || mangaData?.name || titleParam || seriesId}
                        chapters={chapters}
                        lastRead={lastRead}
                    />
                )}

                {/* CHAPTERS */}
                <View style={[S.chSection, { borderTopColor: C.border }]}>
                    <View style={S.chHead}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Text style={S.chSectionTitle}>Chapters</Text>
                            <View style={S.chCountBadge}><Text style={S.chCountText}>{total}</Text></View>
                        </View>
                        <Pressable style={({ pressed }) => [S.sortBtn, { opacity: pressed ? 0.7 : 1 }]} onPress={() => setAscending(v => !v)}>
                            <Ionicons name={ascending ? 'arrow-up' : 'arrow-down'} size={11} color={C.text2} style={{ marginRight: 4 }} />
                            <Text style={S.sortText}>{ascending ? 'Oldest' : 'Newest'}</Text>
                        </Pressable>
                    </View>

                    {totalPages > 1 && (
                        <View style={S.pager}>
                            <Pressable disabled={page <= 1} onPress={() => navPage(-1)} style={({ pressed }) => [S.pageBtn, { opacity: (pressed || page <= 1) ? 0.38 : 1 }]}>
                                <Ionicons name="chevron-back" size={12} color={C.text1} /><Text style={S.pageBtnText}>Prev</Text>
                            </Pressable>
                            <Text style={S.pageInfo}>{start + 1}–{Math.min(start + PAGE_SIZE, total)} of {total}</Text>
                            <Pressable disabled={page >= totalPages} onPress={() => navPage(1)} style={({ pressed }) => [S.pageBtn, { opacity: (pressed || page >= totalPages) ? 0.38 : 1 }]}>
                                <Text style={S.pageBtnText}>Next</Text><Ionicons name="chevron-forward" size={12} color={C.text1} />
                            </Pressable>
                        </View>
                    )}

                    {!!fetchError && (
                        <View style={S.fetchErrorBox}>
                            <Ionicons name="cloud-offline-outline" size={20} color={C.star} />
                            <View style={{ flex: 1, gap: 5 }}>
                                <Text style={S.fetchErrorTitle}>Could not load chapters</Text>
                                <Text selectable style={S.fetchErrorText}>{fetchError}</Text>
                            </View>
                            <Pressable style={S.fetchRetry} onPress={() => setRetryNonce(n => n + 1)} accessibilityRole="button" accessibilityLabel="Retry chapter loading"><Text style={S.fetchRetryText}>Retry</Text></Pressable>
                        </View>
                    )}
                    {!fetchError && !isMangapill && !chapters.length && !loading && (
                        <View style={S.warnBox}>
                            <Ionicons name="alert-circle-outline" size={14} color={C.star} />
                            <Text style={S.warnText}>No chapters found for this series.</Text>
                        </View>
                    )}

                    {paged.map((ch, i) => {
                        const cId = isMangadex ? toMangadexChapterKey(ch.chapter, ch.id) : (ch.id ?? ch.url);
                        const isLast = lastRead === cId;
                        return (
                            <Pressable
                                key={`${cId}-${i}`}
                                onPress={() => handleChapter(ch)}
                                style={({ pressed }) => [
                                    S.chRow,
                                    { backgroundColor: isLast ? 'rgba(52,211,153,0.07)' : i % 2 === 0 ? C.bg1 : C.bg2 },
                                    { opacity: pressed ? 0.72 : 1 },
                                ]}
                            >
                                <View style={[S.chBar, { backgroundColor: isLast ? C.green : 'transparent' }]} />
                                <Text style={[S.chTitle, isLast && { color: C.green, fontWeight: '700' }]}>
                                    {displayTitle(ch)}
                                </Text>
                                {isLast && (
                                    <View style={S.lastBadge}>
                                        <Ionicons name="bookmark" size={9} color={C.green} />
                                        <Text style={S.lastText}>Last read</Text>
                                    </View>
                                )}
                                <Ionicons name="chevron-forward" size={13} color={C.text3} style={{ marginLeft: 'auto' }} />
                            </Pressable>
                        );
                    })}

                    {!paged.length && !loading && !fetchError && <Text style={S.noCh}>No chapters found.</Text>}

                    {totalPages > 1 && (
                        <View style={[S.pager, { marginTop: 8, marginBottom: 24, borderTopWidth: 1, borderTopColor: C.border }]}>
                            <Pressable disabled={page <= 1} onPress={() => navPage(-1)} style={({ pressed }) => [S.pageBtn, { opacity: (pressed || page <= 1) ? 0.38 : 1 }]}>
                                <Ionicons name="chevron-back" size={12} color={C.text1} /><Text style={S.pageBtnText}>Prev</Text>
                            </Pressable>
                            <Text style={S.pageInfo}>Page {page}/{totalPages}</Text>
                            <Pressable disabled={page >= totalPages} onPress={() => navPage(1)} style={({ pressed }) => [S.pageBtn, { opacity: (pressed || page >= totalPages) ? 0.38 : 1 }]}>
                                <Text style={S.pageBtnText}>Next</Text><Ionicons name="chevron-forward" size={12} color={C.text1} />
                            </Pressable>
                        </View>
                    )}
                </View>
                </View>
            </ScrollView>
        </SafeAreaView>
    );
};

export default MangaDetails;

const S = StyleSheet.create({
    safe: { flex: 1, backgroundColor: C.bg1 },
    loadWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    scrollContent: { paddingBottom: 70 },
    detailsContainer: { width: '100%', maxWidth: 1080, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 20 },
    heroGlow: { display: 'none' },
    heroWide: { padding: 28, gap: 28 },
    coverWide: { width: 206, height: 300 },
    heroEyebrow: { fontSize: 10, color: C.text2, fontWeight: '700', letterSpacing: 1.1 },
    heroTitleWide: { fontSize: 32, lineHeight: 40 },
    actionsWide: { gap: 14, paddingHorizontal: 24 },
    chSectionTitle: { color: C.text1, fontSize: 21, fontWeight: '800', letterSpacing: -0.4, marginBottom: 10 },
    topBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: C.bg1, borderBottomWidth: 1, borderBottomColor: C.border },
    logoImg: { width: 30, height: 30, resizeMode: 'contain' },
    topTitle: { flex: 1, fontSize: 14, fontWeight: '600', color: C.text2, letterSpacing: -0.2 },
    hero: { flexDirection: 'row', padding: 18, gap: 16, borderRadius: 10, backgroundColor: C.bg2, borderWidth: 1, borderColor: C.borderMid, overflow: 'hidden', marginBottom: 16 },
    coverShadow: { backgroundColor: C.bg3 },
    cover: { width: 116, height: 170, borderRadius: 6 },
    heroMeta: { flex: 1, gap: 9 },
    heroTitle: { fontSize: 21, fontWeight: '800', color: C.text1, lineHeight: 28, letterSpacing: -0.5 },
    srcRow: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: C.bg3, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
    srcDot: { width: 6, height: 6, borderRadius: 3 },
    srcText: { fontSize: 10, fontWeight: '700', color: '#d0cede', letterSpacing: 0.2 },
    statusPill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderWidth: 1, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 20 },
    statusDot: { width: 6, height: 6, borderRadius: 3 },
    statusText: { fontSize: 11, fontWeight: '600' },
    genreRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
    genreTag: { backgroundColor: C.bg4, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 5 },
    genreText: { fontSize: 10, fontWeight: '600', color: C.text3 },
    genreMore: { fontSize: 10, color: C.text3, paddingVertical: 3 },
    actions: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 12, borderWidth: 1, borderColor: C.border, borderRadius: 10, backgroundColor: C.bg2 },
    readBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: C.accent, paddingVertical: 11, borderRadius: 7 },
    readBtnText: { color: '#fff', fontWeight: '800', fontSize: 13 },
    statusWrap: { position: 'relative' },
    listBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.bg4, borderWidth: 1, borderColor: C.border, paddingHorizontal: 10, paddingVertical: 11, borderRadius: 10 },
    listBtnActive: { borderColor: C.greenBorder, backgroundColor: C.greenDim },
    listBtnText: { fontSize: 12, fontWeight: '600', color: C.text2 },
    statusMask: { position: 'absolute', top: 0, left: -300, right: -300, bottom: -400, zIndex: 98 },
    statusMenu: { position: 'absolute', bottom: 48, right: 0, zIndex: 999, backgroundColor: C.bg3, borderWidth: 1, borderColor: C.borderMid, borderRadius: 12, minWidth: 168, shadowColor: '#000', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.4, shadowRadius: 16, elevation: 14 },
    statusOpt: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 14 },
    statusOptText: { fontSize: 14, color: C.text1 },
    starBtn: { padding: 6 },
    block: { paddingHorizontal: 12, paddingTop: 28, paddingBottom: 22 },
    blockLabel: { fontSize: 12, fontWeight: '700', letterSpacing: 0.5, color: C.text1, marginBottom: 12 },
    synopsis: { fontSize: 14, lineHeight: 24, color: '#bcb9c8' },
    tagsBlock: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 16, paddingBottom: 16, paddingTop: 12, borderTopWidth: 1 },
    tagFull: { backgroundColor: C.bg3, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1, borderColor: C.border },
    tagFullText: { fontSize: 11, color: C.text2 },
    chSection: { borderTopWidth: 1, marginTop: 12, paddingTop: 8 },
    chHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 18, paddingBottom: 12 },
    chCountBadge: { backgroundColor: C.bg4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
    chCountText: { fontSize: 11, fontWeight: '700', color: C.text2 },
    sortBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.bg3, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: C.border },
    sortText: { fontSize: 11, fontWeight: '600', color: C.text2 },
    pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.border },
    pageBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.bg3, borderWidth: 1, borderColor: C.border, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 8 },
    pageBtnText: { fontSize: 12, fontWeight: '600', color: C.text1 },
    pageInfo: { fontSize: 12, color: C.text2 },
    chRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 15, paddingRight: 16, borderBottomWidth: 1, borderBottomColor: C.border },
    chBar: { width: 3, alignSelf: 'stretch', minHeight: 42, marginRight: 13, borderRadius: 1.5 },
    chTitle: { fontSize: 13.5, fontWeight: '500', color: C.text1, flex: 1 },
    lastBadge: { flexDirection: 'row', alignItems: 'center', gap: 3, marginRight: 8 },
    lastText: { fontSize: 10, fontWeight: '700', color: C.green },
    fetchErrorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginVertical: 14, padding: 14, borderRadius: 12, backgroundColor: 'rgba(251,191,36,0.07)', borderWidth: 1, borderColor: 'rgba(251,191,36,0.22)' },
    fetchErrorTitle: { fontSize: 13, fontWeight: '800', color: C.star },
    fetchErrorText: { fontSize: 11, lineHeight: 17, color: C.text2 },
    fetchRetry: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 9, backgroundColor: C.bg4 },
    fetchRetryText: { color: C.text1, fontSize: 12, fontWeight: '700' },
    warnBox: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: 16, padding: 12, borderRadius: 10, backgroundColor: 'rgba(251,191,36,0.07)', borderWidth: 1, borderColor: 'rgba(251,191,36,0.18)' },
    warnText: { flex: 1, fontSize: 12, color: C.star },
    noCh: { padding: 20, textAlign: 'center', fontSize: 14, color: C.text3 },
    statusBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#4CAF50', paddingHorizontal: 12, paddingVertical: 10, borderRadius: 8 },
    statusBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
});