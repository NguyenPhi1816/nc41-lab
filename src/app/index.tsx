import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  ConfirmDeleteRecentModal,
  ConfirmDeleteRecipeModal,
} from "@/components/ConfirmDeleteModal";
import {
  DarkroomHeader,
  HeaderDivider,
  HeaderIconButton,
  HeaderTitle,
} from "@/components/DarkroomHeader";
import {
  ApertureLogoIcon,
  BookmarkIcon,
  ChevronRightIcon,
  ChevronToggleIcon,
  DarkroomGridIcon,
  MoreVertIcon,
  PlusIcon,
  SettingsIcon,
  TrashIcon,
} from "@/components/DarkroomIcons";
import { EmptyImportCard } from "@/components/EmptyImportCard";
import { FilmStockIcon } from "@/components/FilmStockIcon";
import {
  FilterPillBar,
  type FilterPillOption,
} from "@/components/FilterPillBar";
import {
  DarkroomActionBottomSheet,
  RecipeOverflowModal,
  RenameRecipeModal,
  SettingsModal,
} from "@/components/HomeModals";
import { MonoBadge } from "@/components/MonoBadge";
import { PhotoTile } from "@/components/PhotoTile";
import {
  toShareableText,
  type CustomRecipe,
  type RecentEdit,
} from "@/storage/darkroomStorage";
import { useDarkroomStore } from "@/store/useDarkroomStore";
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from "@/theme/darkroom";
import { formatEv, formatHalfStep, formatSignedInt } from "@/utils/formatters";
import { triggerDetentTick } from "@/utils/haptics";
import {
  DYNAMIC_RANGE_META,
  EFFECT_STRENGTH_META,
  FILM_STOCK_META,
  FilmStockId,
  GRAIN_MODE_META,
  GRAIN_SIZE_META,
  GrainMode,
  ORDERED_FILM_STOCKS,
  WHITE_BALANCE_META,
  WhiteBalanceMode,
} from "@nc41-engine";

function buildRecipeSpecRows(
  recipe: CustomRecipe,
): { label: string; value: string }[] {
  const wbValue =
    recipe.wbMode === WhiteBalanceMode.KELVIN
      ? `${recipe.wbKelvin}K`
      : WHITE_BALANCE_META[recipe.wbMode].fullLabel;
  const wbShiftValue = `R ${formatSignedInt(recipe.wbShiftRed)}  B ${formatSignedInt(recipe.wbShiftBlue)}`;
  const grainValue =
    recipe.grain === GrainMode.OFF
      ? "Off"
      : `${GRAIN_MODE_META[recipe.grain].label} · ${GRAIN_SIZE_META[recipe.grainSize].label}`;

  const rows: { label: string; value: string }[] = [
    {
      label: "Film Simulation",
      value: FILM_STOCK_META[recipe.filmStock].displayName,
    },
    {
      label: "Dynamic Range",
      value: DYNAMIC_RANGE_META[recipe.dynamicRange].label,
    },
    { label: "Highlight", value: formatHalfStep(recipe.highlightTone) },
    { label: "Shadow", value: formatHalfStep(recipe.shadowTone) },
    { label: "Color", value: formatSignedInt(Math.round(recipe.color)) },
    {
      label: "Color Chrome Effect",
      value: EFFECT_STRENGTH_META[recipe.colorChromeEffect].label,
    },
    {
      label: "Color Chrome FX Blue",
      value: EFFECT_STRENGTH_META[recipe.colorChromeBlue].label,
    },
    { label: "White Balance", value: wbValue },
    { label: "WB Shift", value: wbShiftValue },
    { label: "Clarity", value: formatSignedInt(Math.round(recipe.clarity)) },
    {
      label: "Sharpness",
      value: formatSignedInt(Math.round(recipe.sharpness)),
    },
    {
      label: "Noise Reduction",
      value: formatSignedInt(Math.round(recipe.noiseReduction)),
    },
    { label: "Grain Effect", value: grainValue },
  ];

  if (recipe.includeExposure) {
    rows.push({
      label: "Exposure",
      value: `${formatEv(recipe.exposureEv)} EV`,
    });
  }

  return rows;
}

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const activeTab = useDarkroomStore((s) => s.activeHomeTab);
  const setActiveTab = useDarkroomStore((s) => s.setActiveHomeTab);
  const recipes = useDarkroomStore((s) => s.recipes);
  const recentEdits = useDarkroomStore((s) => s.recentEdits);
  const cacheSizeMb = useDarkroomStore((s) => s.cacheSizeMb);
  const setEditingRecipeId = useDarkroomStore((s) => s.setEditingRecipeId);
  const prepareEmptyEditor = useDarkroomStore((s) => s.prepareEmptyEditor);
  const setViewerTarget = useDarkroomStore((s) => s.setViewerTarget);
  const showToast = useDarkroomStore((s) => s.showToast);
  const renameRecipe = useDarkroomStore((s) => s.renameRecipe);
  const duplicateRecipe = useDarkroomStore((s) => s.duplicateRecipe);
  const deleteRecipe = useDarkroomStore((s) => s.deleteRecipe);
  const deleteRecentEdits = useDarkroomStore((s) => s.deleteRecentEdits);
  const clearRecentCache = useDarkroomStore((s) => s.clearRecentCache);

  const [showActionSheet, setShowActionSheet] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [recipeFilter, setRecipeFilter] = useState<FilmStockId | null>(null);
  const [expandedRecipeIds, setExpandedRecipeIds] = useState<
    Record<string, boolean>
  >({});
  const toggleRecipeExpanded = (recipeId: string) => {
    setExpandedRecipeIds((prev) => ({
      ...prev,
      [recipeId]: !prev[recipeId],
    }));
  };
  const [menuRecipeTarget, setMenuRecipeTarget] = useState<{
    recipe: CustomRecipe;
    slotLabel: string;
  } | null>(null);
  const [renameTarget, setRenameTarget] = useState<CustomRecipe | null>(null);
  const [deleteRecipeTarget, setDeleteRecipeTarget] =
    useState<CustomRecipe | null>(null);
  const [deleteRecentTarget, setDeleteRecentTarget] =
    useState<RecentEdit | null>(null);

  const filteredRecipes = useMemo(() => {
    const mapped = recipes.map((recipe, index) => ({
      recipe,
      slotNumber: index + 1,
    }));
    if (!recipeFilter) return mapped;
    return mapped.filter((item) => item.recipe.filmStock === recipeFilter);
  }, [recipes, recipeFilter]);

  const homeRecents = useMemo(() => recentEdits.slice(0, 8), [recentEdits]);

  const recipeFilterOptions = useMemo<
    readonly FilterPillOption<FilmStockId | null>[]
  >(
    () => [
      { key: null, label: "All" },
      ...ORDERED_FILM_STOCKS.map((stock) => ({
        key: stock,
        label: FILM_STOCK_META[stock].displayName,
      })),
    ],
    [],
  );

  const openImportEditor = (recipeToApply?: CustomRecipe | null) => {
    prepareEmptyEditor(recipeToApply ?? null);
    router.push("/editor");
  };

  const handleCopyRecipeText = async (recipe: CustomRecipe) => {
    await Clipboard.setStringAsync(toShareableText(recipe));
    showToast(`Copied ${recipe.name}`);
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* Top App Header */}
      <DarkroomHeader
        left={
          <>
            <ApertureLogoIcon size={20} tint={DarkroomColors.pureWhite} />
            <HeaderTitle>NC41 Lab</HeaderTitle>
          </>
        }
        right={
          <HeaderIconButton onPress={() => setShowSettingsModal(true)}>
            <SettingsIcon size={20} tint={DarkroomColors.pureWhite} />
          </HeaderIconButton>
        }
      />

      {/* Tab Content */}
      {activeTab === "DARKROOM" ? (
        <ScrollView
          style={styles.scrollBody}
          contentContainerStyle={styles.darkroomContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Recipes Quick Strip */}
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Recipes</Text>
              <Pressable
                onPress={() => setActiveTab("RECIPES")}
                style={styles.seeAllRow}
              >
                <Text style={styles.seeAllText}>All {recipes.length}</Text>
                <ChevronRightIcon size={14} tint={DarkroomColors.muted} />
              </Pressable>
            </View>

            <FlatList
              data={recipes}
              horizontal
              keyExtractor={(item) => item.id}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.quickRecipeRow}
              renderItem={({ item, index }) => (
                <Pressable
                  onPress={() => openImportEditor(item)}
                  style={({ pressed }) => [
                    styles.quickRecipeCard,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.quickCardTop}>
                    <FilmStockIcon
                      stock={item.filmStock}
                      width={36}
                      height={27}
                    />
                    <MonoBadge label={`C${index + 1}`} />
                  </View>
                  <View style={styles.quickCardBottom}>
                    <Text style={styles.quickCardName} numberOfLines={1}>
                      {item.name}
                    </Text>
                  </View>
                </Pressable>
              )}
              ListEmptyComponent={
                <Pressable
                  onPress={() => {
                    setEditingRecipeId(null);
                    router.push("/recipe-editor");
                  }}
                  style={styles.emptyRecipeCard}
                >
                  <PlusIcon size={18} tint={DarkroomColors.pureWhite} />
                  <Text style={styles.emptyCardText}>New Recipe</Text>
                </Pressable>
              }
            />
          </View>

          {/* Recent Darkroom Edits */}
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Recent</Text>
              {recentEdits.length > 0 ? (
                <Pressable
                  onPress={() => router.push("/library")}
                  style={styles.seeAllRow}
                >
                  <Text style={styles.seeAllText}>See All</Text>
                  <ChevronRightIcon size={14} tint={DarkroomColors.muted} />
                </Pressable>
              ) : null}
            </View>

            {homeRecents.length === 0 ? (
              <EmptyImportCard
                onPress={() => openImportEditor()}
                style={styles.emptyRecentsCard}
              />
            ) : (
              <View style={styles.recentGrid}>
                {homeRecents.map((item) => (
                  <PhotoTile
                    key={item.id}
                    photo={item}
                    onPress={() => {
                      setViewerTarget(item.id, null);
                      router.push("/viewer");
                    }}
                    topRight={
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          setDeleteRecentTarget(item);
                        }}
                        hitSlop={6}
                        style={styles.tileTrashBtn}
                      >
                        <TrashIcon size={14} tint={DarkroomColors.pureWhite} />
                      </Pressable>
                    }
                  />
                ))}
              </View>
            )}
          </View>
        </ScrollView>
      ) : (
        <View style={styles.recipesTabContainer}>
          {/* Filter Pills */}
          <FilterPillBar
            scrollable
            options={recipeFilterOptions}
            selected={recipeFilter}
            onSelect={(next) =>
              setRecipeFilter(
                next === recipeFilter && next !== null ? null : next,
              )
            }
          />

          <FlatList
            data={filteredRecipes}
            keyExtractor={(item) => item.recipe.id}
            contentContainerStyle={styles.recipesListContent}
            showsVerticalScrollIndicator={false}
            renderItem={({ item }) => {
              const { recipe, slotNumber } = item;
              const slotLabel = `C${slotNumber}`;
              const isExpanded = Boolean(expandedRecipeIds[recipe.id]);
              return (
                <Pressable
                  onPress={() => {
                    setEditingRecipeId(recipe.id);
                    router.push("/recipe-editor");
                  }}
                  style={({ pressed }) => [
                    styles.recipeFullCard,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.recipeCardHeader}>
                    <View style={styles.recipeHeaderLeft}>
                      <FilmStockIcon
                        stock={recipe.filmStock}
                        width={42}
                        height={32}
                      />
                      <View style={styles.recipeTitleCol}>
                        <View style={styles.recipeNameRow}>
                          <Text style={styles.recipeName} numberOfLines={1}>
                            {recipe.name}
                          </Text>
                          <MonoBadge label={slotLabel} />
                        </View>
                        <Text style={styles.recipeStockSub}>
                          {FILM_STOCK_META[recipe.filmStock].displayName}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.recipeHeaderActions}>
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          toggleRecipeExpanded(recipe.id);
                        }}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={
                          isExpanded
                            ? "Collapse recipe parameters"
                            : "Expand recipe parameters"
                        }
                        style={styles.headerActionBtn}
                      >
                        <ChevronToggleIcon
                          expanded={!isExpanded}
                          size={16}
                          tint={DarkroomColors.white70}
                        />
                      </Pressable>

                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          setMenuRecipeTarget({ recipe, slotLabel });
                        }}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel="Recipe options"
                        style={styles.headerActionBtn}
                      >
                        <MoreVertIcon size={18} tint={DarkroomColors.white70} />
                      </Pressable>
                    </View>
                  </View>

                  {isExpanded ? (
                    <>
                      <HeaderDivider />

                      <View style={styles.recipeSpecsCol}>
                        {buildRecipeSpecRows(recipe).map((row) => (
                          <View key={row.label} style={styles.recipeSpecRow}>
                            <Text style={styles.recipeSpecLabel}>
                              {row.label}
                            </Text>
                            <Text style={styles.recipeSpecValue}>
                              {row.value}
                            </Text>
                          </View>
                        ))}
                      </View>
                    </>
                  ) : null}
                </Pressable>
              );
            }}
            ListEmptyComponent={
              <View style={styles.emptyRecipesBox}>
                <Text style={styles.emptyCardText}>No Recipes</Text>
              </View>
            }
          />
        </View>
      )}

      {/* Persistent Monochrome Bottom Navigation Bar */}
      <View
        style={[
          styles.bottomBar,
          { paddingBottom: Math.max(insets.bottom, 10) },
        ]}
      >
        <Pressable
          onPress={() => setActiveTab("DARKROOM")}
          style={styles.navTabBtn}
        >
          <DarkroomGridIcon
            size={20}
            tint={
              activeTab === "DARKROOM"
                ? DarkroomColors.pureWhite
                : DarkroomColors.muted
            }
          />
          <Text
            style={[
              styles.navTabLabel,
              {
                color:
                  activeTab === "DARKROOM"
                    ? DarkroomColors.pureWhite
                    : DarkroomColors.muted,
                fontFamily:
                  activeTab === "DARKROOM"
                    ? DarkroomFonts.uiSemiBold
                    : DarkroomFonts.uiMedium,
              },
            ]}
          >
            Darkroom
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            triggerDetentTick();
            setShowActionSheet(true);
          }}
          style={({ pressed }) => [styles.plusFab, pressed && styles.pressed]}
        >
          <PlusIcon size={20} tint={DarkroomColors.pureBlack} />
        </Pressable>

        <Pressable
          onPress={() => setActiveTab("RECIPES")}
          style={styles.navTabBtn}
        >
          <BookmarkIcon
            size={20}
            tint={
              activeTab === "RECIPES"
                ? DarkroomColors.pureWhite
                : DarkroomColors.muted
            }
          />
          <Text
            style={[
              styles.navTabLabel,
              {
                color:
                  activeTab === "RECIPES"
                    ? DarkroomColors.pureWhite
                    : DarkroomColors.muted,
                fontFamily:
                  activeTab === "RECIPES"
                    ? DarkroomFonts.uiSemiBold
                    : DarkroomFonts.uiMedium,
              },
            ]}
          >
            Recipes
          </Text>
        </Pressable>
      </View>

      {/* Modals & Action Bottom Sheet */}
      <DarkroomActionBottomSheet
        visible={showActionSheet}
        onDismiss={() => setShowActionSheet(false)}
        onCameraPress={() => router.push("/camera")}
        onImportRawPress={() => openImportEditor()}
        onNewRecipePress={() => {
          setEditingRecipeId(null);
          router.push("/recipe-editor");
        }}
      />

      <SettingsModal
        visible={showSettingsModal}
        recipesCount={recipes.length}
        recentsCount={recentEdits.length}
        cacheSizeMb={cacheSizeMb}
        onClearCache={async () => {
          await clearRecentCache();
          setShowSettingsModal(false);
        }}
        onDismiss={() => setShowSettingsModal(false)}
      />

      <RecipeOverflowModal
        recipe={menuRecipeTarget?.recipe ?? null}
        slotLabel={menuRecipeTarget?.slotLabel ?? ""}
        onDismiss={() => setMenuRecipeTarget(null)}
        onEdit={() => {
          if (!menuRecipeTarget) return;
          const target = menuRecipeTarget.recipe;
          setMenuRecipeTarget(null);
          setEditingRecipeId(target.id);
          router.push("/recipe-editor");
        }}
        onApplyToPhoto={() => {
          if (!menuRecipeTarget) return;
          const target = menuRecipeTarget.recipe;
          setMenuRecipeTarget(null);
          openImportEditor(target);
        }}
        onRename={() => {
          if (!menuRecipeTarget) return;
          const target = menuRecipeTarget.recipe;
          setMenuRecipeTarget(null);
          setRenameTarget(target);
        }}
        onDuplicate={() => {
          if (!menuRecipeTarget) return;
          const target = menuRecipeTarget.recipe;
          setMenuRecipeTarget(null);
          duplicateRecipe(target);
        }}
        onCopyText={() => {
          if (!menuRecipeTarget) return;
          const target = menuRecipeTarget.recipe;
          setMenuRecipeTarget(null);
          handleCopyRecipeText(target);
        }}
        onDelete={() => {
          if (!menuRecipeTarget) return;
          const target = menuRecipeTarget.recipe;
          setMenuRecipeTarget(null);
          setDeleteRecipeTarget(target);
        }}
      />

      <RenameRecipeModal
        recipe={renameTarget}
        onDismiss={() => setRenameTarget(null)}
        onConfirm={async (newName) => {
          if (renameTarget) {
            await renameRecipe(renameTarget.id, newName);
          }
          setRenameTarget(null);
        }}
      />

      <ConfirmDeleteRecipeModal
        recipe={deleteRecipeTarget}
        onDismiss={() => setDeleteRecipeTarget(null)}
        onConfirm={async () => {
          if (deleteRecipeTarget) {
            await deleteRecipe(deleteRecipeTarget.id);
          }
          setDeleteRecipeTarget(null);
        }}
      />

      <ConfirmDeleteRecentModal
        recent={deleteRecentTarget}
        onDismiss={() => setDeleteRecentTarget(null)}
        onConfirm={async () => {
          if (deleteRecentTarget) {
            await deleteRecentEdits([deleteRecentTarget]);
          }
          setDeleteRecentTarget(null);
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
  scrollBody: {
    flex: 1,
  },
  darkroomContent: {
    paddingVertical: 16,
    gap: 24,
  },
  sectionBlock: {
    gap: 12,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },
  sectionTitle: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 14,
  },
  seeAllRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  seeAllText: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.monoMedium,
    fontSize: 11,
  },
  quickRecipeRow: {
    paddingHorizontal: 16,
    gap: 10,
  },
  quickRecipeCard: {
    width: 164,
    minHeight: 88,
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.surfaceLow,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    padding: 12,
    justifyContent: "space-between",
    gap: 12,
  },
  quickCardTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  quickCardBottom: {
    gap: 3,
  },
  quickCardName: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 13,
  },
  emptyRecipeCard: {
    width: 140,
    minHeight: 104,
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.surfaceLow,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  emptyCardText: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 12,
  },
  emptyRecentsCard: {
    marginHorizontal: 16,
    height: 180,
  },
  recentGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: 16,
    gap: 10,
  },
  tileTrashBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(0, 0, 0, 0.72)",
    alignItems: "center",
    justifyContent: "center",
  },
  recipesTabContainer: {
    flex: 1,
  },
  recipesListContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 12,
  },
  recipeFullCard: {
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.surfaceLow,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    padding: 14,
    gap: 12,
  },
  recipeCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  recipeHeaderLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  recipeTitleCol: {
    flex: 1,
    gap: 3,
  },
  recipeNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  recipeName: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 15,
    flexShrink: 1,
  },
  recipeStockSub: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.ui,
    fontSize: 12,
  },
  recipeHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  headerActionBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  recipeSpecsCol: {
    gap: 6,
  },
  recipeSpecRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  recipeSpecLabel: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.ui,
    fontSize: 12,
  },
  recipeSpecValue: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.monoMedium,
    fontVariant: ["tabular-nums"],
    fontSize: 12,
  },
  emptyRecipesBox: {
    paddingVertical: 48,
    alignItems: "center",
  },
  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    backgroundColor: DarkroomColors.pureBlack,
    borderTopWidth: 1,
    borderTopColor: DarkroomColors.outline,
    paddingTop: 10,
    paddingHorizontal: 16,
  },
  navTabBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 2,
  },
  navTabLabel: {
    fontSize: 11,
  },
  plusFab: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: DarkroomColors.pureWhite,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.82,
  },
});
