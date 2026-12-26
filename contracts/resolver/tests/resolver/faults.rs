use soroban_sdk::{Address, Symbol};

use crate::doubles::{Behavior, Feeds, Slot};

impl Feeds {
    pub fn silence(&self) {
        self.reflector_behaves("base", Behavior::Panic);
        self.redstone_behaves("read_price_data", Behavior::Panic);
        self.chainlink_behaves(Behavior::Panic);
    }

    fn behave(&self, feed: &Address, function: &str, behavior: Behavior) {
        let slot = Slot::Behavior(Symbol::new(&self.env, function));

        self.set(feed, &slot, &behavior);
    }

    pub fn reflector_behaves(&self, function: &str, behavior: Behavior) {
        self.behave(&self.reflector, function, behavior);
    }

    pub fn redstone_behaves(&self, function: &str, behavior: Behavior) {
        self.behave(&self.redstone, function, behavior);
    }

    pub fn chainlink_behaves(&self, behavior: Behavior) {
        self.behave(&self.chainlink, "latest_round", behavior);
    }
}
