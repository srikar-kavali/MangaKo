import { useState, useEffect, useRef } from "react";
import {
    View, SafeAreaView, ScrollView, Image, StyleSheet,
    Pressable, Text, ActivityIndicator, Dimensions, Platform,
    Animated, Modal, FlatList,
} from 'react-native';
import { useLocalSearchParams, useRouter } from "expo-router";
import dragonLogo from "../assets/dragonLogoTransparent.png";
import { getMangapillManga, getChapterPagesMangapill, mangapillChapterNumber, mangapillChapterLabel, proxied as proxiedMangapill } from "../manga_api/mangapill";
import { proxied as proxiedMgeko } from "../manga_api/mgeko";
import {
    getMangadexManga, getChapterPagesMangadex, proxied as proxiedMangadex,
    splitMangadexChapterKey, toMangadexChapterKey,
} from "../manga_api/mangadex";
import { updateLastRead } from "./searchStorage";
import { Ionicons } from '@expo/vector-icons';
import { getOfflineChapter, listOfflineChapters } from '../services/offlineAsura';

const C = {
    bg0:'#000000', bg1:'#07070a', bg2:'#0c0c10', bg3:'#111118',
    border:'rgba(255,255,255,0.08)', text1:'#eeedf0', text2:'#7c7b88', text3:'#38373f',
    accent:'#7c6af5', green:'#34d399', greenDim:'rgba(52,211,153,0.10)', greenBorder:'rgba(52,211,153,0.25)',
};

const BACKEND = (process.env.EXPO_PUBLIC_CHAPTERS_API || '').replace(/\/+$/, '');
const INITIAL_NATIVE_PAGES = 8;
const NATIVE_PAGE_BATCH = 6;
const getW = () => Platform.OS === 'web' ? window.innerWidth : Dimensions.get('window').width;

const normalizeKey = (key) => {
    if (!key) return '';
    if (key.includes('mangapill.com')) {
        const parts = key.split('/').filter(Boolean);
        const index = parts.indexOf('manga');
        if (index !== -1 && parts[index + 1]) {
            return parts.slice(index + 1).join('__');
        }
        return parts.pop() || key;
    }
    return key;
};

const ReadChapter = () => {
    const params = useLocalSearchParams();
    const { seriesId, chapterId, chapterUrl, mangapillUrl, source } = params;
    const router = useRouter();
    const scrollRef = useRef(null);
    const pickerListRef = useRef(null);
    const headerAnim = useRef(new Animated.Value(1)).current;
    const [headerVis, setHeaderVis] = useState(true);
    const tapTimer = useRef(null);

    const isAsura     = source === 'asura';
    const isMgeko     = source === 'mgeko';
    const isMangapill = source === 'mangapill' || !!mangapillUrl;
    const isMangadex  = source === 'mangadex';

    const [selectedCh, setSelectedCh] = useState(chapterId || chapterUrl || null);
    const [pages, setPages] = useState([]);
    const [visibleNativePages, setVisibleNativePages] = useState(INITIAL_NATIVE_PAGES);
    const [allChapters, setAllChapters] = useState([]);
    const [loadingPages, setLoadingPages] = useState(false);
    const [pageError, setPageError] = useState('');
    const [chaptersError, setChaptersError] = useState('');
    const [chapterListRetry, setChapterListRetry] = useState(0);
    const [retryCount, setRetryCount] = useState(0);
    const [imageSizes, setImageSizes] = useState({});
    const [screenWidth, setScreenWidth] = useState(getW());
    const [pickerVisible, setPickerVisible] = useState(false);
    const [fitWidth, setFitWidth] = useState(true);

    useEffect(() => {
        if (Platform.OS !== 'web') return;
        const h = () => setScreenWidth(window.innerWidth);
        window.addEventListener('resize', h);
        return () => window.removeEventListener('resize', h);
    }, []);

    useEffect(() => {
        if (!selectedCh) return;

        const rawKey = seriesId || mangapillUrl;
        if (!rawKey) return;

        const trackingKey = normalizeKey(rawKey);
        if (!trackingKey) return;

        updateLastRead(trackingKey, selectedCh).catch(err => {
            console.error('Failed updating read progress:', err);
        });
    }, [selectedCh, seriesId, mangapillUrl]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            if (!selectedCh) { setPages([]); return; }
            setLoadingPages(true);
            setPageError('');
            setVisibleNativePages(INITIAL_NATIVE_PAGES);
            setImageSizes({});
            scrollRef.current?.scrollTo({ y: 0, animated: false });
            try {
                let urls = [];
                if (isAsura && seriesId) {
                    const offline = await getOfflineChapter(seriesId, selectedCh);
                    if (offline) {
                        urls = offline.pages;
                    } else {
                    if (!BACKEND) throw new Error('EXPO_PUBLIC_CHAPTERS_API is not configured');
                    const requestUrl = `${BACKEND}/api/asura-chapters?seriesId=${encodeURIComponent(seriesId)}&chapterId=${encodeURIComponent(selectedCh)}`;
                    let res;
                    try { res = await fetch(requestUrl); }
                    catch (error) { throw new Error(`Could not reach chapter backend at ${requestUrl}. Check the Network tab for a CORS or connection failure. ${error?.message || ''}`); }
                    if (!res.ok) throw new Error(`Chapter API HTTP ${res.status}: ${requestUrl}`);
                    const json = await res.json();
                    if (!Array.isArray(json?.pages)) throw new Error(`Invalid pages response from ${requestUrl}`);
                    urls = json.pages.map(u => {
                        const workerBase = (process.env.EXPO_PUBLIC_IMAGE_PROXY_URL || '').replace(/\/+$/, '');
                        const proxyBase = workerBase || BACKEND;
                        return `${proxyBase}${workerBase && workerBase.includes('workers.dev') ? '' : '/api/image_proxy'}?url=${encodeURIComponent(u)}`;
                    });
                    }
                } else if (isMgeko && seriesId) {
                    if (!BACKEND) throw new Error('EXPO_PUBLIC_CHAPTERS_API is not configured');
                    const requestUrl = `${BACKEND}/api/mgeko-chapters?seriesId=${encodeURIComponent(seriesId)}&chapterId=${encodeURIComponent(selectedCh)}&live=1`;
                    let res;
                    try { res = await fetch(requestUrl); }
                    catch (error) { throw new Error(`Could not reach chapter backend at ${requestUrl}. ${error?.message || ''}`); }
                    if (!res.ok) throw new Error(`Chapter API HTTP ${res.status}: ${requestUrl}`);
                    const json = await res.json();
                    if (!Array.isArray(json?.pages)) throw new Error(`Invalid pages response from ${requestUrl}`);
                    urls = (json.pages || []).map(u => proxiedMgeko(u));
                } else if (isMangapill) {
                    const raw = await getChapterPagesMangapill(selectedCh);
                    urls = (Array.isArray(raw) ? raw : []).map(u => proxiedMangapill(u));
                } else if (isMangadex && selectedCh) {
                    const { uuid } = splitMangadexChapterKey(selectedCh);
                    if (uuid) {
                        const raw = await getChapterPagesMangadex(uuid);
                        urls = (Array.isArray(raw) ? raw : []).map(u => proxiedMangadex(u));
                    }
                }
                if (!cancelled) {
                    setPages(urls);
                    setTimeout(() => scrollRef.current?.scrollTo({ y: 0, animated: false }), 80);
                }
            } catch (e) {
                console.warn('ReadChapter page request failed:', e?.message || e);
                if (!cancelled) { setPages([]); setPageError(e?.message || 'Unable to load chapter pages.'); }
            } finally {
                if (!cancelled) setLoadingPages(false);
            }
        })();
        return () => { cancelled = true; };
    }, [selectedCh, retryCount]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            if (!seriesId && !mangapillUrl) return;
            setChaptersError('');
            try {
                let chapters = [];
                if (isAsura && seriesId) {
                    if (!BACKEND) throw new Error('EXPO_PUBLIC_CHAPTERS_API is not configured');
                    const res = await fetch(`${BACKEND}/api/asura-chapters?seriesId=${encodeURIComponent(seriesId)}`);
                    if (!res.ok) throw new Error(`Chapter list API HTTP ${res.status}`);
                    const json = await res.json();
                    chapters = (json.chapters || []).map(ch => ({
                        id: ch.id,
                        title: `Chapter ${ch.id}`,
                        number: parseFloat(ch.id) || 0,
                    }));
                } else if (isMgeko && seriesId) {
                    if (!BACKEND) throw new Error('EXPO_PUBLIC_CHAPTERS_API is not configured');
                    const res = await fetch(`${BACKEND}/api/mgeko-chapters?seriesId=${encodeURIComponent(seriesId)}&live=1`);
                    if (!res.ok) throw new Error(`Chapter list API HTTP ${res.status}`);
                    const json = await res.json();
                    chapters = (json.chapters || []).map(ch => ({
                        id: ch.id,
                        title: `Chapter ${ch.id}`,
                        number: parseFloat(ch.id) || 0,
                    }));
                } else if (isMangapill && mangapillUrl) {
                    const data = await getMangapillManga(mangapillUrl);
                    chapters = (data.chapters || []).map((ch, index) => ({
                        id: ch.url,
                        title: mangapillChapterLabel(ch),
                        number: mangapillChapterNumber(ch),
                        originalIndex: index,
                    }));
                } else if (isMangadex && seriesId) {
                    const data = await getMangadexManga(seriesId);
                    chapters = (data.chapters || []).map(ch => ({
                        id: toMangadexChapterKey(ch.chapter, ch.id),
                        title: ch.title || (ch.chapter != null ? `Chapter ${ch.chapter}` : 'Chapter'),
                        number: ch.number ?? 0,
                    }));
                }
                chapters.sort((a, b) => {
                    const aValid = Number.isFinite(a.number), bValid = Number.isFinite(b.number);
                    if (aValid && bValid) return a.number - b.number;
                    if (aValid) return -1;
                    if (bValid) return 1;
                    // Unnumbered MangaPill entries preserve their source order
                    // reversed (the provider normally lists newest first).
                    if (isMangapill) return (b.originalIndex ?? 0) - (a.originalIndex ?? 0);
                    return 0;
                });
                if (!cancelled) {
                    setAllChapters(chapters);
                    if (!selectedCh && chapters.length) setSelectedCh(chapters[0].id);
                }
            } catch (e) {
                if (!cancelled) {
                    if (isAsura && seriesId) {
                        try {
                            const local = (await listOfflineChapters()).filter(item => item.seriesId === seriesId)
                                .map(item => ({ id: item.chapterId, title: `Chapter ${item.chapterId}`, number: Number(item.chapterId) || 0 }))
                                .sort((a, b) => a.number - b.number);
                            if (local.length) {
                                setAllChapters(local);
                                setChaptersError('');
                                if (!selectedCh) setSelectedCh(local[0].id);
                                return;
                            }
                        } catch (_) { /* show original network error */ }
                    }
                    setChaptersError(e?.message || 'Chapter list could not be loaded.');
                    setAllChapters([]);
                }
            }
        })();
        return () => { cancelled = true; };
    }, [seriesId, mangapillUrl, source, chapterListRetry]);

    const toggleHeader = () => {
        clearTimeout(tapTimer.current);
        tapTimer.current = setTimeout(() => {
            const to = headerVis ? 0 : 1;
            Animated.timing(headerAnim, { toValue: to, duration: 200, useNativeDriver: true }).start();
            setHeaderVis(!headerVis);
        }, 80);
    };

    const openPicker = () => {
        const currentIdx = allChapters.findIndex(ch => ch.id === selectedCh);
        setPickerVisible(true);
        if (pickerListRef.current && currentIdx >= 0) {
            setTimeout(() => {
                pickerListRef.current?.scrollToIndex({
                    index: currentIdx,
                    animated: false,
                    viewPosition: 0.5,
                });
            }, 150);
        }
    };

    const displayedPages = Platform.OS === 'web' ? pages : pages.slice(0, visibleNativePages);
    const onReaderScroll = ({ nativeEvent }) => {
        if (Platform.OS === 'web' || loadingPages || visibleNativePages >= pages.length) return;
        const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
        if (contentSize.height - (contentOffset.y + layoutMeasurement.height) < 1800) {
            setVisibleNativePages(current => Math.min(pages.length, current + NATIVE_PAGE_BATCH));
        }
    };

    const idx = allChapters.findIndex(ch => ch.id === selectedCh);
    const hasPrev = idx > 0;
    const hasNext = idx >= 0 && idx < allChapters.length - 1;
    const label = idx >= 0 ? allChapters[idx].title : chapterId ? `Chapter ${chapterId}` : 'Chapter';
    const progress = allChapters.length > 0 ? ((idx + 1) / allChapters.length) * 100 : 0;

    return (
        <SafeAreaView style={S.container}>
            <Animated.View style={[S.header, {
                opacity: headerAnim,
                transform: [{ translateY: headerAnim.interpolate({ inputRange: [0, 1], outputRange: [-60, 0] }) }],
            }]}>
                <View style={S.headerContent}>
                    <Pressable onPress={() => router.replace('/tabs/home')} hitSlop={10}>
                        <Image source={dragonLogo} style={S.logoImg} />
                    </Pressable>
                    <View style={S.headerInfo}>
                        <Text style={S.headerTitle} numberOfLines={1}>{label}</Text>
                        {allChapters.length > 0 && (
                            <Text style={S.headerSub}>{idx + 1} / {allChapters.length}</Text>
                        )}
                    </View>
                    <View style={S.headerActions}>
                        <Pressable onPress={() => router.back()} style={S.headerAction} accessibilityRole="button" accessibilityLabel="Back to series"><Ionicons name="arrow-back" size={18} color={C.text1} /></Pressable>
                        <Pressable onPress={openPicker} style={S.headerAction} accessibilityRole="button" accessibilityLabel="Select chapter" disabled={!allChapters.length}><Ionicons name="list-outline" size={20} color={allChapters.length ? C.text1 : C.text3} /></Pressable>
                        <Pressable onPress={() => setFitWidth(v => !v)} style={[S.headerAction, !fitWidth && S.headerActionSelected]} accessibilityRole="button" accessibilityLabel={fitWidth ? 'Use compact reading width' : 'Use full reading width'}><Ionicons name="resize-outline" size={19} color={C.text1} /></Pressable>
                    </View>
                </View>
                <View style={S.progWrap}>
                    <View style={[S.progFill, { width: `${progress}%` }]} />
                </View>
            </Animated.View>

            <ScrollView
                ref={scrollRef}
                contentContainerStyle={S.scrollContent}
                showsVerticalScrollIndicator={false}
                onTouchEnd={toggleHeader}
                onScroll={onReaderScroll}
                scrollEventThrottle={250}
            >
                {loadingPages && (
                    <View style={S.loadWrap}>
                        <ActivityIndicator size="large" color={C.accent} />
                        <Text style={S.loadText}>Loading pages...</Text>
                    </View>
                )}

                {!loadingPages && displayedPages.map((url, i) => (
                    <View key={i} style={[S.pageWrap, !fitWidth && S.pageWrapCompact]}>
                        {Platform.OS === 'web' ? (
                            <img
                                src={url}
                                style={{ width: '100%', height: 'auto', display: 'block', backgroundColor: '#000' }}
                                loading="lazy"
                                decoding="async"
                            />
                        ) : (
                            <Image
                                source={{ uri: url, cache: 'force-cache' }}
                                style={{
                                    width: '100%',
                                    height: imageSizes[i] ? (fitWidth ? screenWidth : Math.min(screenWidth, 900)) / imageSizes[i] : (fitWidth ? screenWidth : Math.min(screenWidth, 900)) * 1.4,
                                    backgroundColor: '#000',
                                }}
                                onLoad={(e) => {
                                    const src = e.nativeEvent?.source;
                                    if (src?.width && src?.height) setImageSizes(p => ({ ...p, [i]: src.width / src.height }));
                                }}
                                resizeMode="contain"
                            />
                        )}
                    </View>
                ))}

                {!loadingPages && Platform.OS !== 'web' && visibleNativePages < pages.length && (
                    <View style={S.batchHint}><ActivityIndicator size="small" color={C.accent} /><Text style={S.loadText}>More pages appear as you scroll</Text></View>
                )}

                {!loadingPages && pages.length === 0 && (
                    <View style={S.emptyWrap}>
                        {!!pageError && <Text style={S.pageError} selectable>{pageError}</Text>}
                        {!!pageError && <Pressable style={S.retryButton} onPress={() => setRetryCount(v => v + 1)} accessibilityRole="button"><Text style={S.retryLabel}>Retry chapter pages</Text></Pressable>}
                        <Ionicons name="image-outline" size={40} color={C.text3} />
                        <Text style={S.emptyText}>No pages found.</Text>
                    </View>
                )}

                {!!chaptersError && !loadingPages && (
                    <View style={S.listErrorBox}>
                        <Text style={S.listErrorText}>Chapter selection unavailable: {chaptersError}</Text>
                        <Pressable onPress={() => setChapterListRetry(n => n + 1)} style={S.retryButton} accessibilityRole="button"><Text style={S.retryLabel}>Retry chapter list</Text></Pressable>
                    </View>
                )}

                <View style={S.nav}>
                    <Pressable
                        disabled={!hasPrev}
                        onPress={() => hasPrev && setSelectedCh(allChapters[idx - 1].id)}
                        style={({ pressed }) => [S.navBtn, { opacity: (pressed || !hasPrev) ? 0.35 : 1 }]}
                    >
                        <Ionicons name="chevron-back" size={15} color={C.text1} />
                        <Text style={S.navBtnText}>Previous</Text>
                    </Pressable>

                    {hasNext ? (
                        <Pressable
                            onPress={() => setSelectedCh(allChapters[idx + 1].id)}
                            style={({ pressed }) => [S.navBtn, S.navBtnNext, { opacity: pressed ? 0.85 : 1 }]}
                        >
                            <Text style={[S.navBtnText, { color: '#fff' }]}>Next</Text>
                            <Ionicons name="chevron-forward" size={15} color="#fff" />
                        </Pressable>
                    ) : (
                        <Pressable
                            onPress={() => router.replace('/tabs/home')}
                            style={({ pressed }) => [S.navBtn, S.navBtnDone, { opacity: pressed ? 0.85 : 1 }]}
                        >
                            <Ionicons name="home-outline" size={14} color={C.green} />
                            <Text style={[S.navBtnText, { color: C.green }]}>Home</Text>
                        </Pressable>
                    )}
                </View>
            </ScrollView>

            <Modal
                transparent
                visible={pickerVisible}
                animationType="slide"
                onRequestClose={() => setPickerVisible(false)}
            >
                <Pressable style={S.modalOverlay} onPress={() => setPickerVisible(false)}>
                    <View style={S.pickerSheet}>
                        <View style={S.pickerHandle} />
                        <View style={S.pickerHeader}>
                            <Text style={S.pickerHeaderTitle}>Select Chapter</Text>
                            <Pressable onPress={() => setPickerVisible(false)} hitSlop={10}>
                                <Ionicons name="close-circle" size={22} color={C.text2} />
                            </Pressable>
                        </View>
                        <FlatList
                            ref={pickerListRef}
                            data={allChapters}
                            keyExtractor={item => String(item.id)}
                            getItemLayout={(_, index) => ({ length: 48, offset: 48 * index, index })}
                            onScrollToIndexFailed={({ index }) => {
                                setTimeout(() => {
                                    pickerListRef.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 });
                                }, 200);
                            }}
                            renderItem={({ item }) => {
                                const isActive = item.id === selectedCh;
                                return (
                                    <Pressable
                                        style={({ pressed }) => [
                                            S.pickerItem,
                                            isActive && S.pickerItemActive,
                                            pressed && { opacity: 0.7 },
                                        ]}
                                        onPress={() => { setSelectedCh(item.id); setPickerVisible(false); }}
                                    >
                                        <Text style={[S.pickerItemText, isActive && S.pickerItemTextActive]}>
                                            {item.title}
                                        </Text>
                                        {isActive && <Ionicons name="checkmark-sharp" size={16} color={C.accent} />}
                                    </Pressable>
                                );
                            }}
                        />
                    </View>
                </Pressable>
            </Modal>
        </SafeAreaView>
    );
};

export default ReadChapter;

const S = StyleSheet.create({
    container: { flex: 1, backgroundColor: C.bg0 },
    header: { backgroundColor: C.bg3, borderBottomWidth: 1, borderBottomColor: C.border, zIndex: 10 },
    headerContent: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 8 },
    logoImg: { width: 30, height: 30, resizeMode: 'contain' },
    headerInfo: { flex: 1 },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    headerAction: { width: 39, height: 39, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg2, borderWidth: 1, borderColor: C.border },
    headerActionSelected: { backgroundColor: 'rgba(124,106,245,0.25)', borderColor: C.accent },
    headerTitle: { fontSize: 14, fontWeight: '700', color: C.text1 },
    headerSub: { fontSize: 11, color: C.text3, marginTop: 1 },
    progWrap: { height: 2, backgroundColor: C.bg0 },
    progFill: { height: 2, backgroundColor: C.accent },
    scrollContent: { backgroundColor: C.bg0, paddingBottom: 24 },
    pageWrap: { width: '100%', marginBottom: 1, maxWidth: 1800, alignSelf: 'center' },
    pageWrapCompact: { maxWidth: 900 },
    loadWrap: { alignItems: 'center', justifyContent: 'center', paddingVertical: 80, gap: 12 },
    loadText: { color: C.text3, fontSize: 13 },
    batchHint: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10, paddingVertical: 24 },
    emptyWrap: { alignItems: 'center', justifyContent: 'center', paddingVertical: 80, gap: 10 },
    emptyText: { color: C.text3, fontSize: 14 },
    pageError: { color: '#fca5a5', fontSize: 12, lineHeight: 19, textAlign: 'center', maxWidth: 700, paddingHorizontal: 20 },
    retryButton: { paddingHorizontal: 18, paddingVertical: 12, borderRadius: 10, backgroundColor: C.accent, marginTop: 6 },
    retryLabel: { color: '#fff', fontWeight: '800', fontSize: 13 },
    listErrorBox: { alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingVertical: 12 },
    listErrorText: { color: '#fca5a5', fontSize: 12, textAlign: 'center', lineHeight: 19 },
    nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginVertical: 20, paddingHorizontal: 14 },
    navBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, backgroundColor: C.bg3, paddingVertical: 13, borderRadius: 10, borderWidth: 1, borderColor: C.border },
    navBtnNext: { backgroundColor: C.accent, borderColor: C.accent, shadowColor: C.accent, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.35, shadowRadius: 10, elevation: 6 },
    navBtnDone: { backgroundColor: C.greenDim, borderColor: C.greenBorder },
    navBtnText: { color: C.text1, fontWeight: '700', fontSize: 13 },
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
    pickerSheet: { backgroundColor: C.bg3, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, borderBottomWidth: 0, borderColor: C.border, maxHeight: '70%', overflow: 'hidden' },
    pickerHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.12)', alignSelf: 'center', marginTop: 10, marginBottom: 4 },
    pickerHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.border },
    pickerHeaderTitle: { color: C.text1, fontSize: 15, fontWeight: '700' },
    pickerItem: { height: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.03)' },
    pickerItemActive: { backgroundColor: 'rgba(124,106,245,0.10)' },
    pickerItemText: { color: C.text2, fontSize: 14, fontWeight: '500' },
    pickerItemTextActive: { color: C.accent, fontWeight: '700' },
});