import SwiftUI
import SwiftData

/// Choose how much of a food was eaten, optionally override its calories, and log it.
struct LogFoodView: View {
    let item: FoodItem
    let day: Date
    let onDone: () -> Void

    @Environment(\.modelContext) private var modelContext

    enum AmountMode: String, CaseIterable, Identifiable {
        case servings = "Servings"
        case grams = "Grams"
        var id: Self { self }
    }

    @State private var mode: AmountMode = .servings
    @State private var amountText = "1"
    @State private var meal = Meal.suggested()
    @State private var useOwnCalories = false
    @State private var ownCaloriesText = ""

    init(item: FoodItem, day: Date, onDone: @escaping () -> Void) {
        self.item = item
        self.day = day
        self.onDone = onDone
    }

    private var amount: Double? {
        guard let value = parseDecimal(amountText), value > 0 else { return nil }
        return value
    }

    /// Nutrition for the chosen amount, from the database.
    private var estimated: Nutrients? {
        guard let amount else { return nil }
        switch mode {
        case .servings: return item.perServing.scaled(by: amount)
        case .grams: return item.perGram?.scaled(by: amount)
        }
    }

    /// What will be saved, including the user's own calorie number if they entered one.
    private var finalNutrients: Nutrients? {
        guard var nutrients = estimated else { return nil }
        if useOwnCalories {
            guard let calories = parseDecimal(ownCaloriesText), calories >= 0 else { return nil }
            nutrients.calories = calories
        }
        return nutrients
    }

    private var amountDescription: String {
        guard let amount else { return item.servingLabel }
        switch mode {
        case .servings:
            return amount == 1 ? item.servingLabel : "\(amount.amountString(maxFraction: 2)) × \(item.servingLabel)"
        case .grams:
            return "\(amount.amountString()) g"
        }
    }

    var body: some View {
        Form {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.name)
                        .font(.headline)
                    if let detail = item.detail {
                        Text(detail)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    Text(item.source.label)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            Section("Amount") {
                if item.servingGrams != nil {
                    Picker("Measure by", selection: $mode) {
                        ForEach(AmountMode.allCases) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                }
                HStack {
                    TextField("Amount", text: $amountText)
                        .keyboardType(.decimalPad)
                        .font(.title3)
                    Text(mode == .servings ? "serving(s)" : "grams")
                        .foregroundStyle(.secondary)
                    Stepper("Adjust amount", onIncrement: { step(by: 1) }, onDecrement: { step(by: -1) })
                        .labelsHidden()
                }
                if mode == .servings {
                    LabeledContent("1 serving", value: item.servingLabel)
                }
            }

            Section {
                LabeledContent("Estimated") {
                    Text(estimated.map { "\($0.calories.kcalString) kcal" } ?? "—")
                        .font(.headline)
                        .monospacedDigit()
                        .strikethrough(useOwnCalories)
                }
                Toggle("Enter my own calories", isOn: $useOwnCalories)
                if useOwnCalories {
                    NumberField("My calories", text: $ownCaloriesText, unit: "kcal", allowsDecimal: false)
                }
            } header: {
                Text("Calories")
            } footer: {
                if useOwnCalories {
                    Text("Your number is logged instead of the estimate. Other nutrients are still estimated from the database.")
                }
            }

            if let estimated {
                Section("Nutrition for this amount") {
                    NutrientRowsView(nutrients: estimated)
                }
            }

            Section {
                Picker("Meal", selection: $meal) {
                    ForEach(Meal.allCases) { meal in
                        Label(meal.title, systemImage: meal.symbol).tag(meal)
                    }
                }
            }
        }
        .navigationTitle("Log Food")
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .keyboardDoneButton()
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Add") { save() }
                    .disabled(finalNutrients == nil)
            }
        }
        .onChange(of: mode) { oldMode, newMode in
            convertAmount(from: oldMode, to: newMode)
        }
        .onChange(of: useOwnCalories) { _, isOn in
            if isOn, ownCaloriesText.isEmpty, let calories = estimated?.calories {
                ownCaloriesText = String(Int(calories.rounded()))
            }
        }
    }

    private func step(by direction: Double) {
        let increment = mode == .servings ? 0.5 : 10
        let next = max(0, (amount ?? 0) + direction * increment)
        amountText = next.plainString()
    }

    private func convertAmount(from oldMode: AmountMode, to newMode: AmountMode) {
        guard let grams = item.servingGrams, grams > 0, let amount, oldMode != newMode else { return }
        let converted = newMode == .grams ? amount * grams : amount / grams
        amountText = converted.plainString(maxFraction: newMode == .grams ? 0 : 2)
    }

    private func save() {
        guard let nutrients = finalNutrients else { return }
        let entry = FoodEntry(
            name: item.name,
            detail: item.detail,
            meal: meal,
            amountDescription: amountDescription,
            nutrients: nutrients,
            timestamp: Date.logTimestamp(for: day),
            caloriesEnteredManually: useOwnCalories,
            source: item.source
        )
        modelContext.insert(entry)
        onDone()
    }
}
