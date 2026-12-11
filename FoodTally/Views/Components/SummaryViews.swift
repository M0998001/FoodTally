import SwiftUI

/// Ring showing calories eaten against the daily goal.
struct CalorieSummaryCard: View {
    let eaten: Double
    let goal: Double

    private var remaining: Double { goal - eaten }
    private var progress: Double { goal > 0 ? eaten / goal : 0 }
    private var ringColor: Color { progress > 1 ? .orange : .accentColor }

    var body: some View {
        HStack(spacing: 24) {
            ZStack {
                Circle()
                    .stroke(Color.secondary.opacity(0.2), lineWidth: 12)
                Circle()
                    .trim(from: 0, to: min(progress, 1))
                    .stroke(ringColor, style: StrokeStyle(lineWidth: 12, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                VStack(spacing: 0) {
                    Text(abs(remaining).kcalString)
                        .font(.title2.bold())
                        .monospacedDigit()
                    Text(remaining >= 0 ? "left" : "over")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .frame(width: 112, height: 112)
            .animation(.easeInOut, value: progress)

            VStack(alignment: .leading, spacing: 10) {
                stat("Eaten", eaten)
                stat("Goal", goal)
                stat(remaining >= 0 ? "Remaining" : "Over by", abs(remaining))
            }
        }
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
    }

    private func stat(_ title: String, _ value: Double) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
            Text("\(value.kcalString) kcal")
                .font(.headline)
                .monospacedDigit()
        }
    }
}

struct MacroSummaryRow: View {
    let nutrients: Nutrients

    var body: some View {
        HStack {
            macro("Protein", nutrients.protein, .blue)
            Divider()
            macro("Carbs", nutrients.carbs, .orange)
            Divider()
            macro("Fat", nutrients.fat, .pink)
        }
        .padding(.vertical, 4)
    }

    private func macro(_ title: String, _ grams: Double?, _ color: Color) -> some View {
        VStack(spacing: 2) {
            Text("\((grams ?? 0).amountString(maxFraction: 0)) g")
                .font(.headline)
                .monospacedDigit()
            Text(title)
                .font(.caption)
                .foregroundStyle(color)
        }
        .frame(maxWidth: .infinity)
    }
}

/// Lists every nutrient that has a known value.
struct NutrientRowsView: View {
    let nutrients: Nutrients

    var body: some View {
        let known = NutrientField.all.filter { nutrients[keyPath: $0.keyPath] != nil }
        if known.isEmpty {
            Text("No detailed nutrition info available.")
                .foregroundStyle(.secondary)
        }
        ForEach(known) { field in
            LabeledContent {
                Text("\((nutrients[keyPath: field.keyPath] ?? 0).amountString()) \(field.unit)")
                    .monospacedDigit()
            } label: {
                Text(field.name)
                    .padding(.leading, field.isSubItem ? 16 : 0)
                    .foregroundStyle(field.isSubItem ? Color.secondary : Color.primary)
            }
        }
    }
}

struct StatTile: View {
    let title: String
    let value: String

    init(_ title: String, _ value: String) {
        self.title = title
        self.value = value
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value)
                .font(.headline)
                .monospacedDigit()
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A labeled number input used in forms.
struct NumberField: View {
    let title: String
    @Binding var text: String
    let unit: String
    var allowsDecimal = true

    init(_ title: String, text: Binding<String>, unit: String, allowsDecimal: Bool = true) {
        self.title = title
        self._text = text
        self.unit = unit
        self.allowsDecimal = allowsDecimal
    }

    var body: some View {
        HStack {
            Text(title)
            Spacer()
            TextField("—", text: $text)
                .keyboardType(allowsDecimal ? .decimalPad : .numberPad)
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: 110)
            Text(unit)
                .foregroundStyle(.secondary)
                .frame(width: 36, alignment: .leading)
        }
    }
}
