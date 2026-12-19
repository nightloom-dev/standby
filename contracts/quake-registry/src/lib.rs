#![no_std]
use soroban_sdk::{contract, contractimpl, Env};

#[contract]
pub struct QuakeRegistry;

#[contractimpl]
impl QuakeRegistry {
    pub fn __constructor(_env: Env) {}
}

#[cfg(test)]
mod test {
    use super::*;

    #[test]
    fn deploys() {
        let env = Env::default();
        env.register(QuakeRegistry, ());
    }
}
