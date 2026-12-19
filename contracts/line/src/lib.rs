#![no_std]
use soroban_sdk::{contract, contractimpl, Env};

#[contract]
pub struct Line;

#[contractimpl]
impl Line {
    pub fn __constructor(_env: Env) {}
}

#[cfg(test)]
mod test {
    use super::*;

    #[test]
    fn deploys() {
        let env = Env::default();
        let id = env.register(Line, ());
        assert_eq!(env.as_contract(&id, || 1), 1);
    }
}
