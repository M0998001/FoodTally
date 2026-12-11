import SwiftUI
import SwiftData

struct EditEntryView: View {
    let entry: FoodEntry

    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var modelContext

    @State private var name: String
    @State private var amount: String
    @State private var caloriesText: String
    @State private var meal: Meal
    @State private var time: Date

    init(entry: FoodEntry) {
        self.entry = entry
        _name = State(initialValue: entry.name)
        _amount = State(initialValue: entry.amountDescription)
        _caloriesText = State(initialValue: String(Int(entry.calories.rounded())))
        _meal = State(initialValue: entry.meal)
        _time = State(initialValue: entry.timestamp)
    }

    private var calories: Double? {
        guard let value = parseDecimal(caloriesText), value >= 0 else { return nil }
        return value
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Food") {
                    TextField("Name", text: $name)
                    TextField("Amount", text: $amount)
                }
                Section {
                    NumberField("Calories", text: $caloriesText, unit: "kcal")
                } header: {
                    Text("Calories")
                } footer: {
                    if entry.caloriesEnteredManually {
                        Text("You entered this calorie amount yourself.")
                    }
                }
                Section {
                    Picker("Meal", selection: $meal) {
                        ForEach(Meal.allCases) { meal in
                            Label(meal.title, systemImage: meal.symbol).tag(meal)
                        }
                    }
                    DatePicker("Time", selection: $time, in: ...Date.now, displayedComponents: [.date, .hourAndMinute])
                }
                Section("Nutrition") {
                    NutrientRowsView(nutrients: entry.nutrients)
                }
                Section {
                    Button("Delete Entry", role: .destructive) {
                        modelContext.delete(entry)
                        dismiss()
                    }
                }
            }
            .navigationTitle("Edit Entry")
            .navigationBarTitleDisplayMode(.inline)
            .scrollDismissesKeyboard(.interactively)
            .keyboardDoneButton()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }
                        .disabled(calories == nil || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }

    private func save() {
        guard let calories else { return }
        if Int(calories.rounded()) != Int(entry.calories.rounded()) {
            entry.calories = calories
            entry.caloriesEnteredManually = true
        }
        entry.name = name.trimmingCharacters(in: .whitespaces)
        entry.amountDescription = amount
        entry.meal = meal
        entry.timestamp = time
        dismiss()
    }
}
