package com.nc41lab.engine.camera

enum class CameraAspectRatio(
    val label: String,
    val ratioWidthOverHeight: Float
) {
    RATIO_3_4("3:4", 3f / 4f),
    RATIO_2_3("2:3", 2f / 3f),
    RATIO_1_1("1:1", 1f),
    RATIO_4_3("4:3", 4f / 3f),
    RATIO_16_9("16:9", 16f / 9f);

    companion object {
        fun fromAny(raw: String?): CameraAspectRatio {
            val v = raw?.trim()?.uppercase() ?: return RATIO_3_4
            return when (v) {
                "RATIO_3_4", "3:4" -> RATIO_3_4
                "RATIO_2_3", "2:3" -> RATIO_2_3
                "RATIO_1_1", "1:1" -> RATIO_1_1
                "RATIO_4_3", "4:3" -> RATIO_4_3
                "RATIO_16_9", "16:9" -> RATIO_16_9
                else -> values().firstOrNull { it.name == v || it.label == v } ?: RATIO_3_4
            }
        }
    }
}
