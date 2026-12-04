import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmDeleteBatchModal } from '@/components/ConfirmDeleteModal';
import {
  DarkroomHeader,
  HeaderIconButton,
  HeaderPillButton,
  HeaderTitle,
} from '@/components/DarkroomHeader';
import {
  BackArrowIcon,
  CheckmarkIcon,
  CloseIcon,
  DownloadIcon,
  GridColumnsIcon,
  ShareIcon,
  TrashIcon,
} from '@/components/DarkroomIcons';
import {
  FilterPillBar,
  type FilterPillOption,
} from '@/components/FilterPillBar';
import { MonoBadge } from '@/components/MonoBadge';
import { PhotoTile } from '@/components/PhotoTile';
import {
  hasRecentExportedJpeg,
  PhotoSource,
  type RecentEdit,
} from '@/storage/darkroomStorage';
import { useDarkroomStore } from '@/store/useDarkroomStore';
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';
import {
  groupPhotosByDateLabel,
  type PhotoSourceFilter,
} from '@/utils/formatters';
import { triggerDetentTick } from '@/utils/haptics';

const FILTER_OPTIONS: readonly FilterPillOption<PhotoSourceFilter>[] = [
  { key: 'ALL', label: 'All' },
  { key: 'CAMERA', label: 'Camera' },
  { key: 'IMPORTED', label: 'Imported' },
];

export default function PhotoLibraryScreen() {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();

  const recentEdits = useDarkroomStore((s) => s.recentEdits);
  const setViewerTarget = useDarkroomStore((s) => s.setViewerTarget);
  const shareRecentPhotos = useDarkroomStore((s) => s.shareRecentPhotos);
  const exportRecentPhotosBatch = useDarkroomStore(
    (s) => s.exportRecentPhotosBatch
  );
  const deleteRecentEdits = useDarkroomStore((s) => s.deleteRecentEdits);

  const [sourceFilter, setSourceFilter] = useState<PhotoSourceFilter>('ALL');
  const [columns, setColumns] = useState<2 | 3>(2);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBatchDeleteModal, setShowBatchDeleteModal] = useState(false);

  const filteredPhotos = useMemo(() => {
    if (sourceFilter === 'ALL') return recentEdits;
    return recentEdits.filter((item) =>
      sourceFilter === 'CAMERA'
        ? item.source === PhotoSource.CAMERA
        : item.source === PhotoSource.IMPORTED
    );
  }, [recentEdits, sourceFilter]);

  const sections = useMemo(
    () => groupPhotosByDateLabel(filteredPhotos),
    [filteredPhotos]
  );

  const selectedList = useMemo(
    () => filteredPhotos.filter((item) => selectedIds.has(item.id)),
    [filteredPhotos, selectedIds]
  );

  const tileGap = columns === 2 ? 10 : 6;
  const horizontalPad = 16;
  const tileWidth =
    (screenWidth - horizontalPad * 2 - tileGap * (columns - 1)) / columns;

  const toggleSelection = (id: string) => {
    triggerDetentTick();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      if (next.size === 0 && selectMode) {
        // remain in selectMode so user sees Clear/Cancel cleanly
      }
      return next;
    });
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
  };

  const openPhoto = (item: RecentEdit) => {
    setViewerTarget(
      item.id,
      filteredPhotos.map((p) => p.id)
    );
    router.push('/viewer');
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* Top Header */}
      {selectMode ? (
        <DarkroomHeader
          left={
            <>
              <HeaderIconButton onPress={exitSelectMode}>
                <CloseIcon size={20} tint={DarkroomColors.pureWhite} />
              </HeaderIconButton>
              <HeaderTitle>{`${selectedIds.size} Selected`}</HeaderTitle>
            </>
          }
          right={
            <HeaderPillButton
              label={
                selectedIds.size === filteredPhotos.length &&
                filteredPhotos.length > 0
                  ? 'Clear'
                  : 'Select All'
              }
              onPress={() => {
                triggerDetentTick();
                if (selectedIds.size === filteredPhotos.length) {
                  setSelectedIds(new Set());
                } else {
                  setSelectedIds(new Set(filteredPhotos.map((p) => p.id)));
                }
              }}
            />
          }
        />
      ) : (
        <DarkroomHeader
          left={
            <>
              <HeaderIconButton onPress={() => router.back()}>
                <BackArrowIcon size={20} tint={DarkroomColors.pureWhite} />
              </HeaderIconButton>
              <HeaderTitle>Photos</HeaderTitle>
              <MonoBadge label={`${filteredPhotos.length}`} />
            </>
          }
          right={
            <>
              <HeaderIconButton
                onPress={() => {
                  triggerDetentTick();
                  setColumns((c) => (c === 2 ? 3 : 2));
                }}
              >
                <GridColumnsIcon
                  isTwoColumns={columns === 2}
                  size={20}
                  tint={DarkroomColors.pureWhite}
                />
              </HeaderIconButton>
              <HeaderPillButton
                label="Select"
                disabled={filteredPhotos.length === 0}
                onPress={() => {
                  triggerDetentTick();
                  setSelectMode(true);
                }}
              />
            </>
          }
        />
      )}

      {/* Source Filter Strip */}
      <FilterPillBar
        options={FILTER_OPTIONS}
        selected={sourceFilter}
        onSelect={setSourceFilter}
      />

      {/* Date-Grouped Grid */}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingBottom:
              Math.max(insets.bottom, 16) + (selectMode ? 88 : 20),
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {sections.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>No Photos</Text>
          </View>
        ) : (
          sections.map((section) => (
            <View key={section.label} style={styles.sectionGroup}>
              <Text style={styles.sectionDate}>{section.label}</Text>
              <View style={[styles.gridWrap, { gap: tileGap }]}>
                {section.items.map((item) => {
                  const isSelected = selectedIds.has(item.id);
                  const exported = hasRecentExportedJpeg(item);
                  const isCompact = columns === 3;
                  return (
                    <PhotoTile
                      key={item.id}
                      photo={item}
                      width={tileWidth}
                      compact={isCompact}
                      selected={isSelected}
                      bottomVariant="bar"
                      onPress={() => {
                        if (selectMode) {
                          toggleSelection(item.id);
                        } else {
                          openPhoto(item);
                        }
                      }}
                      onLongPress={() => {
                        if (!selectMode) {
                          setSelectMode(true);
                          setSelectedIds(new Set([item.id]));
                        }
                      }}
                      topRight={
                        selectMode ? (
                          <View
                            style={[
                              styles.checkCircle,
                              isSelected
                                ? styles.checkCircleOn
                                : styles.checkCircleOff,
                            ]}
                          >
                            {isSelected ? (
                              <CheckmarkIcon
                                size={12}
                                tint={DarkroomColors.pureBlack}
                              />
                            ) : null}
                          </View>
                        ) : exported && !isCompact ? (
                          <MonoBadge label="JPEG" variant="overlay" />
                        ) : null
                      }
                    />
                  );
                })}
              </View>
            </View>
          ))
        )}
      </ScrollView>

      {/* Floating Multi-Select Batch Action Bar */}
      {selectMode && selectedIds.size > 0 ? (
        <View
          style={[
            styles.batchBar,
            { bottom: Math.max(insets.bottom, 14) },
          ]}
        >
          <Pressable
            onPress={() => shareRecentPhotos(selectedList)}
            style={({ pressed }) => [styles.batchBtn, pressed && styles.pressed]}
          >
            <ShareIcon size={18} tint={DarkroomColors.pureWhite} />
            <Text style={styles.batchText}>Share</Text>
          </Pressable>

          <View style={styles.batchSep} />

          <Pressable
            onPress={() => exportRecentPhotosBatch(selectedList)}
            style={({ pressed }) => [styles.batchBtn, pressed && styles.pressed]}
          >
            <DownloadIcon size={18} tint={DarkroomColors.pureWhite} />
            <Text style={styles.batchText}>Export</Text>
          </Pressable>

          <View style={styles.batchSep} />

          <Pressable
            onPress={() => setShowBatchDeleteModal(true)}
            style={({ pressed }) => [styles.batchBtn, pressed && styles.pressed]}
          >
            <TrashIcon size={18} tint={DarkroomColors.destructive} />
            <Text style={[styles.batchText, { color: DarkroomColors.destructive }]}>
              Delete
            </Text>
          </Pressable>
        </View>
      ) : null}

      <ConfirmDeleteBatchModal
        visible={showBatchDeleteModal}
        count={selectedList.length}
        onDismiss={() => setShowBatchDeleteModal(false)}
        onConfirm={async () => {
          setShowBatchDeleteModal(false);
          await deleteRecentEdits(selectedList);
          exitSelectMode();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: DarkroomColors.pureBlack,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    gap: 20,
  },
  emptyBox: {
    paddingVertical: 80,
    alignItems: 'center',
  },
  emptyText: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 13,
  },
  sectionGroup: {
    gap: 10,
  },
  sectionDate: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.monoSemiBold,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleOn: {
    backgroundColor: DarkroomColors.pureWhite,
  },
  checkCircleOff: {
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    borderWidth: 1.5,
    borderColor: DarkroomColors.pureWhite,
  },
  batchBar: {
    position: 'absolute',
    left: 20,
    right: 20,
    height: 54,
    borderRadius: DarkroomRadii.pill,
    backgroundColor: DarkroomColors.surfaceSheet,
    borderWidth: 1,
    borderColor: DarkroomColors.outlineSheet,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
  },
  batchBtn: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  batchText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 12,
  },
  batchSep: {
    width: 1,
    height: 24,
    backgroundColor: DarkroomColors.outline,
  },
  pressed: {
    opacity: 0.82,
  },
});
