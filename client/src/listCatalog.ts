/** Built-in item suggestions for lists: common grocery and household
    items grouped by the category they land in. Typing in a list's
    add-item box matches against this catalog (the household's own past
    items rank first); tapping a suggestion adds the item into its
    category, creating that category on the list when it's missing. */
export const LIST_CATALOG: Record<string, string[]> = {
  "Fruits & Vegetables": [
    "Apples", "Bananas", "Oranges", "Lemons", "Limes", "Grapes", "Strawberries",
    "Blueberries", "Raspberries", "Watermelon", "Pineapple", "Mango", "Avocado",
    "Peaches", "Pears", "Cherries", "Kiwi", "Cantaloupe",
    "Potatoes", "Sweet potatoes", "Onions", "Garlic", "Tomatoes", "Bell pepper",
    "Cucumber", "Lettuce", "Spinach", "Carrots", "Broccoli", "Cauliflower",
    "Green beans", "Corn", "Celery", "Mushrooms", "Zucchini", "Cabbage",
    "Kale", "Asparagus", "Jalapeños", "Ginger", "Cilantro", "Parsley",
    "Vegetables", "Salad mix", "Coleslaw mix",
  ],
  "Dairy & Eggs": [
    "Milk", "Eggs", "Butter", "Cheese", "Shredded cheese", "Sliced cheese",
    "Cream cheese", "Sour cream", "Yogurt", "Greek yogurt", "Heavy cream",
    "Half and half", "Coffee creamer", "Almond milk", "Oat milk", "Cottage cheese",
    "Parmesan", "Mozzarella", "Whipped cream", "Ice cream",
  ],
  "Meat & Seafood": [
    "Chicken breast", "Chicken thighs", "Whole chicken", "Chicken wings",
    "Ground beef", "Steak", "Pork chops", "Pork ribs", "Bacon", "Sausage",
    "Hot dogs", "Deli turkey", "Deli ham", "Salami", "Pepperoni",
    "Salmon", "Shrimp", "Tilapia", "Catfish", "Crab legs", "Ground turkey",
    "Turkey breast", "Roast beef", "Meatballs",
  ],
  Pantry: [
    "Rice", "Pasta", "Spaghetti", "Mac and cheese", "Flour", "Sugar",
    "Brown sugar", "Salt", "Black pepper", "Olive oil", "Vegetable oil",
    "Canned tomatoes", "Tomato sauce", "Pasta sauce", "Peanut butter", "Jelly",
    "Honey", "Maple syrup", "Cereal", "Oatmeal", "Pancake mix", "Syrup",
    "Canned beans", "Black beans", "Chickpeas", "Canned corn", "Soup",
    "Chicken broth", "Beef broth", "Tuna", "Mayonnaise", "Ketchup", "Mustard",
    "Hot sauce", "BBQ sauce", "Ranch dressing", "Salad dressing", "Soy sauce",
    "Vinegar", "Baking powder", "Baking soda", "Vanilla extract", "Cinnamon",
    "Garlic powder", "Onion powder", "Paprika", "Chili powder", "Taco seasoning",
    "Tortillas", "Taco shells", "Salsa", "Pickles", "Olives", "Crackers",
    "Granola bars", "Trail mix", "Mixed nuts", "Raisins", "Coffee", "Tea",
    "Coffee filters", "Sugar substitute",
  ],
  Frozen: [
    "Frozen pizza", "Frozen vegetables", "Frozen fruit", "French fries",
    "Tater tots", "Chicken nuggets", "Frozen chicken", "Fish sticks",
    "Frozen shrimp", "Popsicles", "Frozen waffles", "Frozen pancakes",
    "Frozen burritos", "Ice",
  ],
  Drinks: [
    "Orange juice", "Apple juice", "Lemonade", "Soda", "Cola", "Sprite",
    "Ginger ale", "Bottled water", "Sparkling water", "Sports drinks",
    "Iced tea", "Energy drinks", "Beer", "Wine", "Chocolate milk",
  ],
  Snacks: [
    "Potato chips", "Tortilla chips", "Pretzels", "Popcorn", "Cookies",
    "Candy", "Chocolate", "Gum", "Mints", "Fruit snacks", "Beef jerky",
    "Peanuts", "Cashews", "Almonds", "Pistachios", "Sunflower seeds",
    "Rice cakes", "Cheese crackers", "Donuts", "Cake", "Pie", "Brownies",
  ],
  Bakery: [
    "Bread", "White bread", "Wheat bread", "Bagels", "English muffins",
    "Croissants", "Muffins", "Burger buns", "Hot dog buns", "Dinner rolls",
    "Tortilla wraps", "Pita bread", "Cornbread mix",
  ],
  Household: [
    "Paper towels", "Toilet paper", "Facial tissues", "Tissue", "Napkins",
    "Paper plates", "Plastic cups", "Plastic utensils", "Trash bags",
    "Aluminum foil", "Plastic wrap", "Parchment paper", "Ziploc bags",
    "Storage containers", "Dish soap", "Dishwasher pods", "Laundry detergent",
    "Fabric softener", "Dryer sheets", "Bleach", "All-purpose cleaner",
    "Glass cleaner", "Bathroom cleaner", "Toilet cleaner", "Toilet bowl cleaner", "Floor cleaner", "Laundry pods", "Paper towels holder", "Disinfectant wipes", "Sponges",
    "Paper towels holder", "Light bulbs", "Batteries", "Candles", "Matches",
    "Lighter", "Air freshener", "Hand soap", "Bar soap", "Body wash",
    "Shampoo", "Conditioner", "Toothpaste", "Toothbrush", "Dental floss",
    "Mouthwash", "Deodorant", "Lotion", "Sunscreen", "Lip balm",
  ],
  "Health & Beauty": [
    "Face wash", "Facial cleanser", "Moisturizer", "Makeup remover",
    "Cotton balls", "Cotton swabs", "Bandages", "Pain reliever", "Ibuprofen",
    "Acetaminophen", "Cold medicine", "Allergy medicine", "Vitamins",
    "Cough drops", "Hand sanitizer", "Rubbing alcohol", "Hydrogen peroxide",
    "Razors", "Shaving cream", "Hair gel", "Hair spray", "Nail polish",
    "Feminine hygiene", "Pads", "Tampons",
  ],
  Baby: [
    "Diapers", "Baby wipes", "Baby formula", "Baby food", "Baby shampoo",
    "Baby lotion", "Pacifiers", "Bottles",
  ],
  Pet: [
    "Dog food", "Cat food", "Dog treats", "Cat treats", "Cat litter",
    "Dog shampoo", "Pet waste bags",
  ],
};

/** Flat suggestion list: one entry per catalog item with its category. */
export const LIST_SUGGESTIONS: { text: string; category: string }[] = Object.entries(
  LIST_CATALOG,
).flatMap(([category, items]) => items.map((text) => ({ text, category })));

/** Store-aisle order for auto-sorting uncategorized items: things you'd
    grab near each other sort near each other. No categories are created
    or shown — this only decides the order. */
const AISLE_ORDER = [
  "Fruits & Vegetables",
  "Bakery",
  "Meat & Seafood",
  "Dairy & Eggs",
  "Frozen",
  "Pantry",
  "Snacks",
  "Drinks",
  "Household",
  "Health & Beauty",
  "Baby",
  "Pet",
];

const ITEM_AISLE = new Map<string, number>();
for (const [category, items] of Object.entries(LIST_CATALOG)) {
  const rank = AISLE_ORDER.indexOf(category);
  for (const item of items) ITEM_AISLE.set(item.toLowerCase(), rank < 0 ? AISLE_ORDER.length : rank);
}

/** Aisle rank for an item name; unknown items sort last. Matches the
    full name first, then any catalog item contained in the name
    ("organic milk" -> Milk). */
export function aisleRank(text: string): number {
  const t = text.trim().toLowerCase();
  const exact = ITEM_AISLE.get(t);
  if (exact != null) return exact;
  let best = AISLE_ORDER.length;
  for (const [item, rank] of ITEM_AISLE) {
    if (t.includes(item) && rank < best) best = rank;
  }
  return best;
}

const ITEM_CATEGORY = new Map<string, string>();
for (const [category, items] of Object.entries(LIST_CATALOG)) {
  for (const item of items) ITEM_CATEGORY.set(item.toLowerCase(), category);
}

/** Auto category for an item the catalog recognizes, else null.
    Used for auto headers on grocery-style lists; unrecognized items
    (goal lists and the like) get no header. */
export function aisleCategory(text: string): string | null {
  const t = text.trim().toLowerCase();
  const exact = ITEM_CATEGORY.get(t);
  if (exact) return exact;
  let best: string | null = null;
  let bestRank = AISLE_ORDER.length;
  for (const [item, category] of ITEM_CATEGORY) {
    if (t.includes(item)) {
      const rank = AISLE_ORDER.indexOf(category);
      if (rank >= 0 && rank < bestRank) {
        bestRank = rank;
        best = category;
      }
    }
  }
  return best;
}
