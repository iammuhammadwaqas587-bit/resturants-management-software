<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

class AllergensSeeder extends Seeder
{
    public function run(): void
    {
        $allergens = [
            ['code' => 'gluten', 'name' => 'Gluten / Wheat'],
            ['code' => 'dairy', 'name' => 'Dairy / Milk'],
            ['code' => 'eggs', 'name' => 'Eggs'],
            ['code' => 'peanuts', 'name' => 'Peanuts'],
            ['code' => 'tree_nuts', 'name' => 'Tree Nuts'],
            ['code' => 'soy', 'name' => 'Soybeans'],
            ['code' => 'fish', 'name' => 'Fish'],
            ['code' => 'shellfish', 'name' => 'Crustacean Shellfish'],
            ['code' => 'sesame', 'name' => 'Sesame'],
        ];

        $now = now();
        foreach ($allergens as $allergen) {
            DB::table('allergens')->updateOrInsert(
                ['code' => $allergen['code']],
                ['name' => $allergen['name'], 'created_at' => $now, 'updated_at' => $now]
            );
        }
    }
}
