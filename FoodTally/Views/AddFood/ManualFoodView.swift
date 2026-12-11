import SwiftUI
import SwiftData

/// Log any food with your own calorie number (and optional nutrients), and optionally
/// save it to My Foods so it appears in search next time.
struct ManualFoodView: View {
    let day: Date
    let onDone: () -> Void

    @Environment(\.modelContext) private var modelContext

    @State private var name: String
    @State private var servingName = "1 serving"
    @State private var caloriesText = ""
    @State private var nutrientTexts: [String: String] = [:]
    @State private var meal = Meal.suggested()
    @State private var saveToMyFoods = true

    init(day: Date, initialName: String = "", onDone: @escaping () -> Void) {
        self.day = day
        self.onDone = onDone
        _name = State(initialValue: initialName)
    }

    private var trimmedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var nutrients: Nutrients? {
        guard let calories = parseDecimal(caloriesText), calories >= 0 else { return nil }
        var result = Nutrients(calories: calories)
        for field in NutrientField.all {
            result[keyPath: field.keyPath] = parseDecimal(nutrientTexts[field.id, default: ""])
        }
        return result
    }

    var body: some View {
        Form {
            Section("Food") {
                TextField("Name (optional for quick add)", text: $name)
                TextField("Serving, e.g. 1 bowl", text: $servingName)
            }

            Section("Calories") {
                NumberField("Calories", text: $caloriesText, unit: "kcal")
            }

            Section {
                ForEach(NutrientField.all) { field in
                    NumberField(field.name, text: binding(for: field), unit: field.unit)
                }
            } header: {
                Text("Other nutrition (optional)")
            } footer: {
                Text("Fill in whatever is on the label. Leave the rest blank.")
            }

            Section {
                Picker("Meal", selection: $meal) {
                    ForEach(Meal.allCases) { meal in
                        Label(meal.title, systemImage: meal.symbol).tag(meal)
                    }
                }
                if !trimmedName.isEmpty {
                    Toggle("Save to My Foods", isOn: $saveToMyFoods)
                }
            }
        }
        .navigationTitle("Enter Food")
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .keyboardDoneButton()
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Add") { save() }
                    .disabled(nutrients == nil)
            }
        }
    }

    private func binding(for field: NutrientField) -> Binding<String> {
        Binding(
            get: { nutrientTexts[field.id, default: ""] },
            set: { nutrientTexts[field.id] = $0 }
        )
    }

    private func save() {
        guard let nutrients else { return }
        let serving = servingName.trimmingCharacters(in: .whitespacesAndNewlines)
        let servingLabel = serving.isEmpty ? "1 serving" : serving

        modelContext.insert(FoodEntry(
            name: trimmedName.isEmpty ? "Quick add" : trimmedName,
            meal: meal,
            amountDescription: servingLabel,
            nutrients: nutrients,
            timestamp: Date.logTimestamp(for: day),
            caloriesEnteredManually: true,
            source: .custom
        ))

        if saveToMyFoods && !trimmedName.isEmpty {
            let nameToMatch = trimmedName
            let descriptor = FetchDescriptor<CustomFood>(predicate: #Predicate<CustomFood> { $0.name == nameToMatch })
            if let existing = try? modelContext.fetch(descriptor).first {
                existing.servingName = servingLabel
                existing.update(with: nutrients)
            } else {
                modelContext.insert(CustomFood(name: trimmedName, servingName: servingLabel, nutrients: nutrients))
            }
        }
        onDone()
    }
}
