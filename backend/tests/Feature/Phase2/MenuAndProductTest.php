<?php

namespace Tests\Feature\Phase2;

use Database\Seeders\AllergensSeeder;
use Database\Seeders\RolesAndPermissionsSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class MenuAndProductTest extends TestCase
{
    use RefreshDatabase;

    public function test_menu_category_product_variations_and_modifiers_lifecycle(): void
    {
        $this->seed(RolesAndPermissionsSeeder::class);
        $this->seed(AllergensSeeder::class);

        $bootstrap = $this->postJson('/api/v1/auth/setup-wizard/bootstrap', [
            'restaurant' => [
                'name' => 'Cedar & Flame',
                'address_line_1' => '100 Pine St',
                'city' => 'Portland',
                'country_code' => 'US',
                'phone' => '+1-503-555-0190',
                'currency_code' => 'USD',
                'currency_symbol' => '$',
                'timezone' => 'America/Los_Angeles',
                'default_tax_rate' => 0,
                'tax_inclusive' => false,
                'service_charge_rate' => 0,
            ],
            'branch' => [
                'name' => 'Main',
                'code' => 'MAIN',
                'floors' => [['name' => 'Dining', 'table_count' => 4]],
            ],
            'kitchen_stations' => ['Grill', 'Drinks'],
            'owner' => [
                'name' => 'Owner',
                'email' => 'owner@cedarflame.local',
                'password' => 'StrongPass!2026',
                'pin' => '1234',
            ],
        ]);
        $token = $bootstrap->json('data.token');

        $menu = $this->withToken($token)->postJson('/api/v1/menu', [
            'name' => 'All-Day Dining',
            'description' => 'Core lunch and dinner menu',
        ])->assertCreated();

        $category = $this->withToken($token)->postJson('/api/v1/menu/categories', [
            'menu_id' => $menu->json('data.id'),
            'name' => 'Burgers',
        ])->assertCreated();

        $modGroup = $this->withToken($token)->postJson('/api/v1/modifier-groups', [
            'name' => 'Cheese & Add-Ons',
            'is_required' => false,
            'min_selections' => 0,
            'max_selections' => 3,
            'modifiers' => [
                ['name' => 'Aged Cheddar', 'price_delta' => 1.50, 'is_default' => true],
                ['name' => 'Smoked Bacon', 'price_delta' => 2.50],
            ],
        ])->assertCreated();

        $product = $this->withToken($token)->postJson('/api/v1/products', [
            'category_id' => $category->json('data.id'),
            'name' => 'Wagyu Smash Burger',
            'sku' => 'BRG-001',
            'base_price' => 16.50,
            'prep_time_minutes' => 14,
            'dietary_tags' => ['halal'],
            'modifier_group_ids' => [$modGroup->json('data.id')],
            'variations' => [
                ['name' => 'Single Patty', 'price' => 16.50, 'is_default' => true],
                ['name' => 'Double Patty', 'price' => 21.00, 'is_default' => false],
            ],
        ])->assertCreated();

        $this->withToken($token)
            ->patchJson('/api/v1/products/' . $product->json('data.id') . '/availability', ['is_sold_out' => true])
            ->assertOk()
            ->assertJsonPath('data.is_sold_out', true);
    }
}
